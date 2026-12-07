"""Contrato SSH restrito do Windows, com token apenas em memória e pipe."""

import base64
import json
import math
from pathlib import Path
import re
import subprocess

TOLERANCIA_AGENDAMENTO_SEGUNDOS = 15


def executar_ssh(comando):
    if not (comando in ('status', 'status-v2', 'prepare', 'cancel') or
            re.fullmatch(r'prepare-v2 [0-9a-f]{32}', comando) or
            re.fullmatch(r'(?:confirm|confirm-v2) [A-Za-z0-9+/]{43}=', comando) or
            re.fullmatch(r'cancel-v2 [0-9a-f]{32}', comando)):
        raise ValueError('Comando SSH fora da lista permitida')
    # O token de confirmação não aparece na linha de comando nem em arquivo.
    configuracao = '\n'.join(('Host luna-pc-energia', ' HostName 192.168.1.100',
        ' User usuario', ' BatchMode yes', ' ConnectTimeout 2', ' IdentitiesOnly yes',
        ' StrictHostKeyChecking yes', ' RequestTTY no',
        ' IdentityFile ' + str(Path.home() / '.ssh/luna_pc_principal'), ' RemoteCommand ' + comando, ''))
    return subprocess.run(('ssh', '-F', '/dev/stdin', '-T', 'luna-pc-energia'), input=configuracao,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=6.0)


class EnergiaWindows:
    def __init__(self, transporte=executar_ssh):
        self.transporte = transporte
        self.habilitada = False
        self.protocolo = None

    def _chamar(self, comando):
        resposta = self.transporte(comando)
        legado = (comando == 'status-v2' and resposta.returncode == 1 and
                  isinstance(resposta.stdout, str) and resposta.stdout.strip() == 'LUNA_UNAUTHORIZED_COMMAND')
        if (resposta.returncode != 0 and not legado) or not isinstance(resposta.stdout, str) or len(resposta.stdout) > 8192:
            raise ValueError('Controlador Windows sem resposta válida')
        return resposta.stdout.strip()

    def _json(self, comando):
        resultado = json.loads(self._chamar(comando))
        if type(resultado) is not dict or resultado.get('protocolo') != 2:
            raise ValueError('Protocolo Windows inválido')
        return resultado

    def consultar(self):
        self.habilitada = False
        if self.protocolo != 1:
            bruto = self._chamar('status-v2')
            if bruto == 'LUNA_UNAUTHORIZED_COMMAND':
                self.protocolo = 1
            else:
                resultado = json.loads(bruto)
                if type(resultado) is not dict or resultado.get('protocolo') != 2:
                    raise ValueError('Estado Windows inválido')
                self.protocolo = 2
                self.habilitada = resultado.get('habilitada') is True
                encerramento = resultado.get('encerramento')
                evidencia = {}
                if (type(encerramento) is dict
                        and type(encerramento.get('operacao_id')) is str
                        and re.fullmatch(r'[0-9a-f]{32}', encerramento['operacao_id'])
                        and type(encerramento.get('agendado_em')) in (int, float)
                        and math.isfinite(encerramento['agendado_em']) and encerramento['agendado_em'] > 0):
                    evidencia['encerramento'] = {chave: encerramento[chave] for chave in ('operacao_id', 'agendado_em')}
                # Devolver somente campos enumerados; prepare é o único retorno com token.
                return {'disponivel': True, 'habilitada': self.habilitada,
                        'protocolo': 2, **evidencia,
                        **{chave: resultado.get(chave) for chave in ('estado', 'operacao_id', 'agendado_em')}}
        return {'disponivel': False, 'habilitada': False, 'protocolo': 1,
                'estado': 'indisponivel', 'motivo': 'O controlador Windows requer o protocolo real v2.'}

    @staticmethod
    def _validar_token(token):
        if type(token) is not str or not re.fullmatch(r'[A-Za-z0-9+/]{43}=', token):
            raise ValueError('Autorização Windows inválida')
        if len(base64.b64decode(token, validate=True)) != 32:
            raise ValueError('Autorização Windows inválida')
        return token

    def agendar(self, operacao_id, agendado_em, *, simulacao=False):
        if simulacao:
            raise ValueError('Simulação de desligamento indisponível')
        if not re.fullmatch(r'[0-9a-f]{32}', operacao_id):
            raise ValueError('Operação inválida')
        # prepare-v2 valida habilitacao e fila no Windows sob o mutex. Evita uma
        # consulta redundante antes do preparo, preservando a verificacao posterior.
        preparo = self._json('prepare-v2 ' + operacao_id)
        if preparo.get('operacao_id') != operacao_id or preparo.get('habilitada') is not True:
            raise ValueError('Preparação pertence a outra operação')
        token = self._validar_token(preparo.get('token'))
        resultado = self._json('confirm-v2 ' + token)
        if resultado.get('operacao_id') != operacao_id:
            raise ValueError('Confirmação pertence a outra operação')
        posterior = self.consultar()
        confirmado = (resultado.get('confirmado') is True and posterior['estado'] == 'agendado'
                       and posterior.get('operacao_id') == operacao_id
                       and type(posterior.get('agendado_em')) in (int, float)
                       and abs(posterior['agendado_em'] - agendado_em) <= TOLERANCIA_AGENDAMENTO_SEGUNDOS)
        return {**posterior, 'confirmado': confirmado}

    def cancelar(self, agendado_em, operacao_id=None):
        if self.protocolo != 2 or not self.habilitada or not re.fullmatch(r'[0-9a-f]{32}', operacao_id or ''):
            raise ValueError('Cancelamento real Windows indisponível')
        anterior = self.consultar()
        if anterior.get('operacao_id') != operacao_id or anterior.get('agendado_em') != agendado_em:
            raise ValueError('Agendamento pertence a outra operação')
        resultado = self._json('cancel-v2 ' + operacao_id)
        posterior = self.consultar()
        return {**posterior, 'confirmado': resultado.get('confirmado') is True and posterior['estado'] == 'ocioso'}
