"""Adaptadores enumerados de energia. Nenhuma execução arbitrária ou sudo."""

import json
import time

from .coleta import executar_comando
from .energia_windows import EnergiaWindows

BASE_LOGIN = ('busctl', '--system', '--no-pager', '--timeout=2')
DESTINO_LOGIN = ('org.freedesktop.login1', '/org/freedesktop/login1', 'org.freedesktop.login1.Manager')


class EnergiaHomeLab:
    def __init__(self, executor=executar_comando, *, habilitada=False, relogio=time.time):
        self.executor, self.habilitada, self.relogio = executor, habilitada, relogio

    def _executar(self, argumentos):
        resposta = self.executor(argumentos, timeout=3)
        if resposta.returncode != 0:
            raise ValueError('Energia sem autorização ou resposta')
        return resposta.stdout

    def consultar(self):
        resposta = self._executar(BASE_LOGIN + ('--json=short', 'get-property') + DESTINO_LOGIN + ('ScheduledShutdown',))
        objeto = json.loads(resposta)
        dados = objeto.get('data')
        if (objeto.get('type') != '(st)' or type(dados) is not list or len(dados) != 2
                or type(dados[0]) is not str or type(dados[1]) is not int or dados[1] < 0):
            raise ValueError('Estado de energia inválido')
        capacidade = None
        if self.habilitada:
            capacidade = self._executar(BASE_LOGIN + ('call',) + DESTINO_LOGIN + ('CanPowerOff',)).strip()
        return {'disponivel': True, 'habilitada': self.habilitada and capacidade == 's "yes"',
                'autorizacao': capacidade,
                'estado': 'agendado' if dados[0] else 'ocioso',
                'tipo': dados[0], 'agendado_em': dados[1] / 1_000_000 if dados[0] and dados[1] != 2**64 - 1 else None}

    def agendar(self, operacao_id, agendado_em, *, simulacao=False):
        if not self.habilitada or simulacao:
            raise ValueError('Ativação de energia pendente')
        # Timestamp fixo: o broker responde antes da interrupção, com 60s para cancelar.
        instante = int(agendado_em * 1_000_000)
        if not 55 <= instante / 1_000_000 - self.relogio() <= 60:
            raise ValueError('Prazo de agendamento inválido')
        if self.consultar()['estado'] != 'ocioso':
            raise ValueError('Já existe agendamento')
        self._executar(BASE_LOGIN + ('call',) + DESTINO_LOGIN + ('ScheduleShutdown', 'st', 'poweroff', str(instante)))
        posterior = self.consultar()
        return {**posterior, 'confirmado': posterior['tipo'] == 'poweroff' and posterior['agendado_em'] == instante / 1_000_000}

    def cancelar(self, agendado_em, operacao_id=None):
        if not self.habilitada:
            raise ValueError('Ativação de energia pendente')
        anterior = self.consultar()
        if anterior['tipo'] != 'poweroff' or anterior['agendado_em'] != agendado_em:
            raise ValueError('Agendamento não pertence à operação')
        self._executar(BASE_LOGIN + ('call',) + DESTINO_LOGIN + ('CancelScheduledShutdown',))
        posterior = self.consultar()
        return {**posterior, 'confirmado': posterior['estado'] == 'ocioso'}


