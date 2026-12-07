"""Confirmação de energia vinculada ao canal; reserva, serialização e auditoria."""

from copy import deepcopy
import math
import os
import re
import secrets
import socket
import threading
import time

from .energia_adaptadores import EnergiaHomeLab, EnergiaWindows

ALVOS = {'pc_principal': 'PC Principal (Windows)', 'homelab': 'Servidor Homelab (Ubuntu)'}
CONFIRMACAO = 'Tenho certeza'
TOLERANCIA_AGENDAMENTO_SEGUNDOS = 15
MAC_PC_PRINCIPAL_PADRAO = '08:bf:b8:a4:93:75'


def _enviar_wol_udp(mac):
    limpo = re.sub(r'[:-]', '', str(mac or '').strip())
    if not re.fullmatch(r'[0-9a-fA-F]{12}', limpo):
        raise ValueError('Endereço MAC inválido')
    pacote = b'\xff' * 6 + bytes.fromhex(limpo) * 16
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.settimeout(2)
        for destino in ('255.255.255.255', '192.168.1.100'):
            sock.sendto(pacote, (destino, 9))


def falha(estado, resposta):
    return {'ok': False, 'confirmado': False, 'estado': estado, 'resposta': resposta}


class EnergiaComputadores:
    def __init__(self, auditoria, adaptadores=None, *, relogio=time.time, monotono=time.monotonic, enviar_wol=None):
        self.auditoria = auditoria
        self.adaptadores = adaptadores or {'homelab': EnergiaHomeLab(), 'pc_principal': EnergiaWindows()}
        self.relogio, self.monotono = relogio, monotono
        self.enviar_wol = enviar_wol or _enviar_wol_udp
        self.trava = threading.Lock()
        self.pendentes, self.resultados = {}, {}

    def _auditar(self, registro):
        if self.auditoria(deepcopy(registro)) is not True:
            raise ValueError('Auditoria indisponível')

    def consultar(self, alvo):
        try:
            resultado = self.adaptadores[alvo].consultar()
            dono = self.auditoria.agendamento_energia(alvo)
            agendamento_id = dono.get('agendamento_id', dono['operacao_id']) if dono else None
            proprio = (dono is not None and resultado.get('estado') == 'agendado'
                       and (resultado.get('operacao_id') == agendamento_id if resultado.get('operacao_id') else
                            resultado.get('agendado_em') == dono.get('agendado_em')))
            reversivel = (type(resultado.get('agendado_em')) in (int, float) and
                          resultado['agendado_em'] - self.relogio() >= 5)
            return {**resultado, 'cancelavel': proprio and resultado.get('habilitada') is True and reversivel,
                    'operacao_id': agendamento_id if proprio else None}
        except Exception:
            return {'disponivel': False, 'habilitada': False, 'estado': 'indisponivel', 'cancelavel': False}

    def tratar(self, dados, sessao):
        if (type(dados) is not dict or type(sessao) is not str or not 1 <= len(sessao) <= 128
                or set(dados) - {'etapa', 'alvo', 'identificador', 'confirmacao'}):
            raise ValueError('Contrato de energia inválido')
        etapa = dados.get('etapa')
        if etapa == 'consultar' and set(dados) == {'etapa'}:
            # Consultas externas são limitadas pelos adaptadores; nenhuma agenda criada.
            return {alvo: self.consultar(alvo) for alvo in ALVOS}
        with self.trava:
            agora = self.monotono()
            self.pendentes = {n: p for n, p in self.pendentes.items() if p['prazo'] > agora}
            if etapa == 'preparar' and set(dados) == {'etapa', 'alvo'} and dados['alvo'] in ALVOS:
                alvo = dados['alvo']
                if any(p['alvo'] == alvo or p['sessao'] == sessao for p in self.pendentes.values()):
                    return falha('confirmacao_pendente', 'Já existe uma revisão para este computador; cancele ou aguarde o prazo.')
                anterior = self.consultar(alvo)
                if anterior.get('habilitada') is not True:
                    return falha('ativacao_pendente', 'O controle de energia aguarda ativação autorizada e contrato validado.')
                if not anterior.get('disponivel') or anterior.get('estado') != 'ocioso':
                    return falha('estado_indisponivel', 'Não confirmei o computador disponível e sem agendamento.')
                try:
                    ultimo = self.auditoria.agendamento_energia(alvo)
                except Exception:
                    return falha('auditoria_indisponivel', 'Não foi possível conferir o último despacho de energia.')
                if ultimo and ultimo.get('estado') in ('despacho_reservado', 'indeterminado'):
                    encerramento = anterior.get('encerramento')
                    instante = encerramento.get('agendado_em') if type(encerramento) is dict else None
                    instante_anterior = ultimo.get('agendado_em')
                    identidade = ultimo.get('agendamento_id', ultimo.get('operacao_id'))
                    comprovado = (alvo == 'pc_principal' and type(encerramento) is dict
                        and type(identidade) is str and encerramento.get('operacao_id') == identidade
                        and type(instante) in (int, float) and math.isfinite(instante)
                        and type(instante_anterior) in (int, float) and math.isfinite(instante_anterior)
                        and abs(instante - instante_anterior) <= TOLERANCIA_AGENDAMENTO_SEGUNDOS and instante < self.relogio())
                    if not comprovado:
                        return falha('revisao_necessaria', 'O último despacho ficou incerto. Confira o computador e a auditoria antes de solicitar outro desligamento.')
                    try:
                        # Prova de boot posterior vem do controlador Windows, nunca do modelo.
                        # Encerrado significa que nao pode mais disparar, sem presumir efeito fisico.
                        self._auditar({**ultimo, 'estado': 'encerrado'})
                    except Exception:
                        return falha('auditoria_indisponivel', 'Não foi possível registrar o encerramento da operação anterior.')
                if len(self.resultados) >= 4096:
                    return falha('limite_operacoes', 'Limite de operações da sessão atingido.')
                nonce = secrets.token_urlsafe(32)
                self.pendentes[nonce] = {'alvo': alvo, 'sessao': sessao, 'prazo': agora + 90,
                                         'frase': CONFIRMACAO, 'operacao_id': secrets.token_hex(16)}
                return {'ok': True, 'confirmado': False, 'estado': 'aguardando_confirmacao',
                        'identificador': nonce, 'confirmacao': CONFIRMACAO, 'expira_em': self.relogio() + 90,
                        'alvo': alvo, 'equipamento': ALVOS[alvo],
                        'operacao_id': self.pendentes[nonce]['operacao_id'],
                        'resposta': f'Tem certeza que deseja desligar o {ALVOS[alvo]}?'}
            if etapa == 'desistir' and set(dados) == {'etapa', 'identificador'}:
                preparo = self.pendentes.get(dados['identificador'])
                if preparo and preparo['sessao'] == sessao:
                    del self.pendentes[dados['identificador']]
                    return {'ok': True, 'confirmado': True, 'estado': 'revisao_cancelada'}
                return falha('confirmacao_invalida', 'A revisão não pertence a esta sessão ou expirou.')
            if etapa == 'cancelar' and set(dados) == {'etapa', 'alvo'} and dados['alvo'] in ALVOS:
                return self._cancelar(dados['alvo'], sessao)
            if etapa == 'acordar' and set(dados) == {'etapa', 'alvo'} and dados['alvo'] == 'pc_principal':
                return self._acordar_pc(sessao)
            if etapa != 'confirmar' or set(dados) != {'etapa', 'identificador', 'confirmacao'}:
                raise ValueError('Etapa de energia inválida')
            nonce = dados['identificador']
            if type(nonce) is not str or not 16 <= len(nonce) <= 128:
                raise ValueError('Identificador inválido')
            if nonce in self.resultados:
                anterior = self.resultados[nonce]
                return ({**deepcopy(anterior['resultado']), 'repetida': True} if anterior['sessao'] == sessao else
                        falha('sessao_divergente', 'A confirmação pertence a outra sessão.'))
            preparo = self.pendentes.get(nonce)
            if preparo is None or preparo['sessao'] != sessao or dados['confirmacao'] != preparo['frase']:
                return falha('confirmacao_invalida', 'A confirmação precisa corresponder à revisão vigente desta sessão.')
            del self.pendentes[nonce]
            resultado = falha('indeterminado', 'Não confirmei o agendamento. Consulte o estado; não repita a operação.')
            self.resultados[nonce] = {'sessao': sessao, 'resultado': resultado}
            registro = {'tipo': 'energia', 'alvo': preparo['alvo'], 'acao': 'desligar',
                        'operacao_id': preparo['operacao_id'], 'sessao': sessao,
                        'agendado_em': int(self.relogio()) + 60, 'estado': 'despacho_reservado'}
            try:
                self._auditar(registro)
                posterior = self.adaptadores[preparo['alvo']].agendar(registro['operacao_id'], registro['agendado_em'])
                if (posterior.get('confirmado') is True
                      and type(posterior.get('agendado_em')) in (int, float)
                      and abs(posterior['agendado_em'] - registro['agendado_em']) <= TOLERANCIA_AGENDAMENTO_SEGUNDOS):
                    registro['agendado_em'] = posterior['agendado_em']
                    resultado = {'ok': True, 'confirmado': True, 'estado': 'agendado',
                                 'agendado_em': registro['agendado_em'], 'alvo': preparo['alvo'],
                                 'operacao_id': registro['operacao_id'],
                                 'resposta': f'O desligamento do {ALVOS[preparo["alvo"]]} foi agendado para daqui a 60 segundos. Você pode cancelar nesse intervalo.'}
                self._auditar({**registro, 'estado': resultado['estado']})
            except Exception:
                resultado = falha('indeterminado', 'Não confirmei o agendamento e sua auditoria final. Consulte o computador; não repita a operação.')
            self.resultados[nonce]['resultado'] = resultado
            return deepcopy(resultado)

    def _cancelar(self, alvo, sessao):
        try:
            dono = self.auditoria.agendamento_energia(alvo)
        except Exception:
            return falha('auditoria_indisponivel', 'Não foi possível consultar a propriedade do agendamento.')
        if not dono:
            return falha('sem_agendamento_luna', 'Não há agendamento da Luna identificado para cancelar.')
        # Preserva o timestamp original na reserva: recuperação após queda continua possível.
        agendamento_id = dono.get('agendamento_id', dono['operacao_id'])
        registro = {**dono, 'operacao_id': secrets.token_hex(16), 'agendamento_id': agendamento_id, 'acao': 'cancelar',
                    'sessao': sessao, 'estado': 'despacho_reservado'}
        try:
            estado = self.consultar(alvo)
            if not estado.get('cancelavel'):
                raise ValueError('Agendamento da Luna não observado')
            self._auditar(registro)
            posterior = self.adaptadores[alvo].cancelar(estado['agendado_em'], agendamento_id)
            confirmado = posterior.get('confirmado') is True and posterior.get('estado') == 'ocioso'
            self._auditar({**registro, 'estado': 'cancelado' if confirmado else 'indeterminado'})
            if confirmado:
                return {'ok': True, 'confirmado': True, 'estado': 'cancelado',
                        'operacao_id': registro['operacao_id'],
                        'resposta': 'O cancelamento foi confirmado no computador.'}
        except Exception:
            pass
        return {**falha('indeterminado', 'Não confirmei o cancelamento. Consulte o computador; não presuma que o agendamento foi interrompido.'),
                'operacao_id': registro['operacao_id']}

    def _acordar_pc(self, sessao):
        atual = self.consultar('pc_principal')
        if atual.get('estado') == 'ocioso' or atual.get('disponivel') is True:
            return {
                'ok': True, 'confirmado': True, 'estado': 'ja_online',
                'resposta': 'O PC Principal já está ligado.',
            }
        mac = os.environ.get('LUNA_PC_PRINCIPAL_MAC', MAC_PC_PRINCIPAL_PADRAO)
        operacao_id = secrets.token_hex(16)
        registro = {
            'tipo': 'energia_wol', 'alvo': 'pc_principal', 'acao': 'acordar',
            'operacao_id': operacao_id, 'sessao': sessao,
            'instante': int(self.relogio()), 'estado': 'despacho_reservado',
        }
        try:
            self._auditar(registro)
        except Exception:
            return falha('auditoria_indisponivel', 'Não foi possível auditar o envio de Wake-on-LAN.')
        try:
            self.enviar_wol(mac)
            self._auditar({**registro, 'estado': 'wol_enviado'})
        except Exception:
            try:
                self._auditar({**registro, 'estado': 'indeterminado'})
            except Exception:
                pass
            return falha('falha_wol', 'Não foi possível enviar o sinal Wake-on-LAN para o PC Principal.')
        return {
            'ok': True, 'confirmado': True, 'estado': 'wol_enviado',
            'resposta': 'Sinal Wake-on-LAN enviado para ligar o PC Principal.',
        }
