"""Broker Unix privado: coleta desacoplada, agenda offline e protocolo limitado."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import signal
import socket
import stat
import struct
import time

from .coleta import ColetorHost
from .conhecimento import ConhecimentoPessoal
from .estado import EstadoLuna
from .operacoes import COMANDOS_LOG, OperacoesHost
from .auditoria_execucao import AuditoriaExecucao
from .energia import EnergiaComputadores

ACOES = frozenset({'consultar', 'historico', 'preferencias', 'memorias', 'tarefas', 'regras',
                   'operacao', 'energia', 'logs', 'evento', 'backup', 'estado_voz', 'conhecimento'})
EVENTOS = frozenset({'wake_detectada', 'captura_iniciada', 'captura_encerrada',
                     'audio_recebido', 'reproducao_iniciada', 'reproducao_encerrada',
                     'erro_captura', 'erro_reproducao', 'reconectando', 'ociosa',
                     'erro_assistente', 'erro_transporte', 'erro_ferramenta',
                     'processando', 'ferramenta_iniciada', 'ferramenta_concluida'})


def _objeto(pares):
    resultado = {}
    for chave, valor in pares:
        if chave in resultado:
            raise ValueError('Campo duplicado')
        resultado[chave] = valor
    return resultado


def validar_pedido(quadro):
    if not quadro.endswith(b'\n') or len(quadro) > 16384:
        raise ValueError('Pedido fora do limite')
    pedido = json.loads(quadro, object_pairs_hook=_objeto,
                        parse_constant=lambda _: (_ for _ in ()).throw(ValueError('Número inválido')))
    if (type(pedido) is not dict or set(pedido) != {'versao', 'acao', 'dados', 'sessao'}
            or type(pedido['versao']) is not int or pedido['versao'] != 1
            or pedido['acao'] not in ACOES or type(pedido['dados']) is not dict
            or type(pedido['sessao']) is not str or not 1 <= len(pedido['sessao']) <= 128):
        raise ValueError('Contrato inválido')
    return pedido


def preparar_diretorio(caminho):
    caminho = Path(caminho)
    if caminho.is_symlink():
        raise ValueError('Link não permitido')
    caminho.mkdir(parents=True, exist_ok=True, mode=0o700)
    if caminho.stat().st_uid != os.getuid() or caminho.resolve() != caminho.absolute():
        raise ValueError('Diretório não pertence ao serviço')
    caminho.chmod(0o700)


def captura_local_ativa():
    for caminho in Path('/proc').glob('[0-9]*/comm'):
        try:
            if caminho.read_text().strip() == 'parec':
                return True
        except FileNotFoundError:
            continue  # Processo encerrado entre listagem e leitura.
        except OSError:
            return None
    return False


class BrokerLuna:
    def __init__(self, diretorio, socket_local, *, executar_audio=True, habilitar_energia_homelab=False,
                 diretorio_cerebro=None, diretorio_backup_ha=None):
        self.diretorio, self.socket_local = Path(diretorio), Path(socket_local)
        self.diretorio_cerebro = Path(diretorio_cerebro) if diretorio_cerebro else self.diretorio / 'cerebro'
        self.diretorio_backup_ha = (Path(diretorio_backup_ha) if diretorio_backup_ha
                                    else Path.home() / '.local/state/luna-backups/ha-agendado')
        self.estado = EstadoLuna(self.diretorio)
        self.estado.recuperar_agenda_interrompida()
        self.coletor = ColetorHost()
        self.conhecimento = ConhecimentoPessoal(self.diretorio_cerebro)
        self.operacoes = OperacoesHost(auditoria=AuditoriaExecucao(self.diretorio))
        self.energia = EnergiaComputadores(AuditoriaExecucao(self.diretorio))
        self.energia.adaptadores['homelab'].habilitada = habilitar_energia_homelab
        self.ultimo = {}
        self.inventario = {}
        self.eventos = []
        self.ocupacao = asyncio.Semaphore(4)
        self.trabalhos_ipc = set()
        self.estado_voz = {'instante': 0, 'ativa': None}
        self.executar_audio = executar_audio
        self.sequencia = 0

    async def tratar(self, pedido):
        acao, dados, sessao = pedido['acao'], pedido['dados'], pedido['sessao']
        if acao == 'energia':
            return await asyncio.to_thread(self.energia.tratar, dados, sessao)
        if acao == 'conhecimento':
            return await asyncio.to_thread(self.conhecimento.tratar, dados)
        if acao == 'consultar':
            if dados:
                raise ValueError('Consulta não recebe parâmetros')
            operacional = await asyncio.to_thread(self.estado.snapshot)
            backup_ha = await asyncio.to_thread(self._ler_status_backup_ha)
            return {'disponivel': bool(self.ultimo), 'coletado_em': self.ultimo.get('coletado_em'),
                    'host': {**self.ultimo, **self.inventario, 'backup_ha': backup_ha},
                    'operacional': operacional, 'eventos': self.eventos[-32:],
                    'permissoes': {'containers': ['jellyfin'], 'servicos': ['jbl-keepalive.timer'],
                                   'logs': sorted(COMANDOS_LOG)},
                    'limitacoes': ['SMART indisponível quando ferramenta não instalada.',
                        'Telemetria não comprova som audível na JBL ou energia da tela AOC.',
                        'Consulta de atualizações depende do cache local; nenhuma instalação automática.']}
        if acao == 'historico':
            if set(dados) - {'horas'} or type(dados.get('horas', 24)) is not int or not 1 <= dados.get('horas', 24) <= 168:
                raise ValueError('Período inválido')
            return {'amostras': await asyncio.to_thread(self.estado.historico, dados.get('horas', 24))}
        if acao == 'operacao':
            if dados.get('etapa') == 'preparar':
                if set(dados) - {'etapa', 'tipo', 'alvo', 'operacao'}:
                    raise ValueError('Campos inesperados')
                if dados.get('tipo') == 'servidor':
                    return {'ok': False, 'confirmado': False, 'estado': 'indisponivel',
                        'resposta': 'Operação crítica indisponível: confirmação humana e privilégio do serviço não foram validados.'}
                preparo = {chave: dados[chave] for chave in ('tipo', 'alvo') if chave in dados}
                preparo['acao'] = dados.get('operacao')
                resultado = await asyncio.to_thread(self.operacoes.preparar, preparo, sessao)
                if resultado.get('ok'):
                    resultado.update(identificador=resultado['nonce'], confirmacao=resultado['frase_confirmacao'],
                                     estado='aguardando_confirmacao', confirmado=False)
            elif dados.get('etapa') == 'confirmar':
                if set(dados) - {'etapa', 'identificador', 'confirmacao'}:
                    raise ValueError('Confirmação não altera argumentos')
                # Auditoria durável anterior ao despacho. Em caso de queda, não repetir.
                await asyncio.to_thread(self.estado.auditar, 'confirmacao_solicitada',
                                        'administracao', 'despacho_nao_confirmado', sessao[:64])
                resultado = await asyncio.to_thread(self.operacoes.confirmar,
                    {'nonce': dados.get('identificador'), 'frase': dados.get('confirmacao')}, sessao)
            else:
                raise ValueError('Etapa inválida')
            await asyncio.to_thread(self.estado.auditar, 'operacao', 'administracao',
                                    str(resultado.get('estado', 'indeterminado'))[:80], sessao[:64])
            return resultado
        if acao == 'logs':
            if set(dados) - {'alvo', 'filtro'} or type(dados.get('alvo')) is not str or type(dados.get('filtro', '')) is not str or len(dados.get('filtro', '')) > 80:
                raise ValueError('Filtro inválido')
            return await asyncio.to_thread(self.operacoes.logs, dados['alvo'], dados.get('filtro', ''))
        if acao == 'evento':
            campos_ids = {'sessao_id', 'turno_id', 'chamada_id', 'operacao_id'}
            if (set(dados) - {'tipo', 'origem', 'monotonico_ms'} - campos_ids
                    or not {'tipo', 'origem'} <= set(dados) or dados['tipo'] not in EVENTOS
                    or dados['origem'] not in ('satelite', 'assistente')):
                raise ValueError('Evento inválido')
            if any(type(dados[campo]) is not str or len(dados[campo]) != 32
                   or any(caractere not in '0123456789abcdef' for caractere in dados[campo])
                   for campo in campos_ids & dados.keys()):
                raise ValueError('Correlação inválida')
            if 'monotonico_ms' in dados and (type(dados['monotonico_ms']) is not int
                                            or dados['monotonico_ms'] < 0):
                raise ValueError('Marco inválido')
            self.sequencia += 1
            self.eventos.append({**dados, 'sequencia': self.sequencia, 'instante': time.time()})
            self.eventos = self.eventos[-64:]
            return {'registrado': True}
        if acao == 'estado_voz':
            if dados.keys() != {'ativa'} or type(dados['ativa']) is not bool or sessao != 'observador-ha':
                raise ValueError('Estado de voz inválido')
            self.estado_voz = {'instante': time.monotonic(), 'ativa': dados['ativa']}
            return {'registrado': True}
        if acao == 'backup':
            if dados != {'confirmar': True}:
                raise ValueError('Backup manual exige confirmação')
            return await asyncio.to_thread(self.backup)
        return await asyncio.to_thread(self.estado.tratar, acao, dados, sessao)

    def backup(self):
        from contextlib import closing
        import sqlite3
        destino = self.diretorio / 'backups' / str(time.time_ns())
        destino.mkdir(parents=True, mode=0o700)
        arquivos = []
        for origem in self.diretorio.glob('*.sqlite'):
            if origem.is_symlink():
                raise ValueError('Banco inválido')
            with closing(sqlite3.connect(origem)) as banco, closing(sqlite3.connect(destino / origem.name)) as copia, copia:
                banco.backup(copia)
                if copia.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                    raise ValueError('Backup não verificado')
            (destino / origem.name).chmod(0o600)
            arquivos.append(origem.name)
        return {'estado': 'backup_verificado', 'confirmado': True, 'identificador': destino.name,
                'arquivos': arquivos, 'escopo': 'Somente bancos operacionais Luna; não inclui HA ou segredos.'}

    def _ler_status_backup_ha(self):
        pasta = self.diretorio_backup_ha
        arquivo = pasta / 'ultimo-backup.json'
        try:
            if pasta.is_symlink() or arquivo.is_symlink() or not arquivo.is_file():
                return {'disponivel': False}
            flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
            fd = os.open(arquivo, flags)
            with os.fdopen(fd, 'rb') as fp:
                info = os.fstat(fp.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size > 8192:
                    return {'disponivel': False}
                dados = json.loads(fp.read(8192).decode('utf-8'))
            if type(dados) is not dict:
                return {'disponivel': False}
            return {
                'disponivel': bool(dados.get('confirmado', True)),
                'confirmado': bool(dados.get('confirmado', True)),
                'instante': dados.get('instante') if type(dados.get('instante')) in (int, float) else None,
                'arquivo': str(dados.get('arquivo') or '')[:120],
                'tamanho_bytes': dados.get('tamanho_bytes') if type(dados.get('tamanho_bytes')) is int else None,
                'arquivos_incluidos': dados.get('arquivos_incluidos') if type(dados.get('arquivos_incluidos')) is int else None,
                'sha256_curto': str(dados.get('sha256_curto') or '')[:16],
                'escopo': str(dados.get('escopo') or '')[:240],
            }
        except (OSError, ValueError):
            return {'disponivel': False}

    async def cliente(self, leitor, escritor):
        try:
            credenciais = escritor.get_extra_info('socket').getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
            _, uid, _ = struct.unpack('3i', credenciais)
            if uid not in (0, os.getuid()):
                raise ValueError('Cliente não autorizado')
            async with asyncio.timeout(5):
                pedido = validar_pedido(await leitor.readline())
            resultado = await self.despachar(pedido)
            resposta = json.dumps({'ok': True, 'resultado': resultado}, ensure_ascii=False, allow_nan=False).encode()
            if len(resposta) > 1024 * 1024:
                raise ValueError('Resposta excedida')
        except TimeoutError:
            resposta = b'{"ok":true,"resultado":{"confirmado":false,"estado":"indeterminado","resposta":"O prazo terminou; nao repita a acao. Consulte o estado e a auditoria."}}'
        except Exception:
            resposta = b'{"ok":false,"erro":"pedido_recusado","mensagem":"Operacao indisponivel ou parametros invalidos."}'
        try:
            escritor.write(resposta + b'\n')
            async with asyncio.timeout(2):
                await escritor.drain()
        except (OSError, TimeoutError):
            pass
        finally:
            escritor.close()
            try:
                async with asyncio.timeout(2):
                    await escritor.wait_closed()
            except (OSError, TimeoutError):
                pass

    async def despachar(self, pedido):
        # A vaga pertence ao trabalho efetivo, não à espera do cliente. Uma
        # thread de operação não é cancelada por timeout de asyncio.to_thread.
        if len(self.trabalhos_ipc) >= 4:
            raise ValueError('Concorrência esgotada')
        trabalho = asyncio.create_task(self.tratar(pedido))
        self.trabalhos_ipc.add(trabalho)

        def concluido(tarefa):
            self.trabalhos_ipc.discard(tarefa)
            if not tarefa.cancelled():
                tarefa.exception()  # Consome falha sem registrar detalhes sensíveis.

        trabalho.add_done_callback(concluido)
        return await asyncio.wait_for(asyncio.shield(trabalho), timeout=10)

    async def coletar(self):
        while True:
            inicio = time.monotonic()
            try:
                resultado = await asyncio.to_thread(self.coletor.coletar)
                await asyncio.to_thread(self.estado.registrar_amostra, resultado)
                self.ultimo = resultado
            except Exception:
                await asyncio.to_thread(self.estado.registrar_incidente, 'falha_coleta',
                                        'A coleta local falhou; dados anteriores podem estar desatualizados.')
            await asyncio.sleep(max(5, 30 - (time.monotonic() - inicio)))

    async def agenda(self):
        while True:
            try:
                ocorrencias = await asyncio.to_thread(self.estado.verificar_agenda)
                for ocorrencia in ocorrencias:
                    identificador = ocorrencia.get('id', ocorrencia.get('identificador'))
                    try:
                        resultado = await self.tocar_alerta(identificador)
                        if resultado == 'cancelado':
                            continue
                        try:
                            await asyncio.to_thread(self.estado.registrar_resultado_alarm, identificador,
                                                    'reproduzido' if resultado == 'reproduzido' else 'falha')
                        except ValueError:
                            # Cancelamento pode vencer também a gravação do resultado.
                            if not await asyncio.to_thread(self.estado.ocorrencia_ativa, identificador):
                                continue
                            raise
                        if resultado != 'reproduzido':
                            await asyncio.to_thread(self.estado.registrar_incidente, 'audio_alarme',
                                                    'Alarme registrado no painel; som local não confirmado.')
                    except Exception:
                        await asyncio.to_thread(self.estado.registrar_incidente, 'falha_alarme',
                                                'Falha em uma ocorrência; demais alarmes continuam no lote.')
            except Exception:
                await asyncio.to_thread(self.estado.registrar_incidente, 'falha_agenda',
                                        'A agenda local falhou; verificar tarefas pendentes.')
            await asyncio.sleep(1)

    async def inventariar(self):
        while True:
            try:
                armazenamento = await asyncio.to_thread(self.coletor.armazenamento)
                atualizacoes = await asyncio.to_thread(self.coletor.atualizacoes)
                self.inventario = {'armazenamento': armazenamento, 'atualizacoes': atualizacoes}
            except Exception:
                self.inventario = {'armazenamento': None, 'atualizacoes': None}
            await asyncio.sleep(6 * 3600)

    def impedimento_voz(self):
        voz = self.estado_voz
        # Fim de turno não libera captura. Atestado ausente/expirado falha fechado.
        if time.monotonic() - voz['instante'] > 10 or voz['ativa'] is None:
            return 'estado_voz_desconhecido'
        if voz['ativa'] or any(e['tipo'] == 'wake_detectada' and
                              time.time() - e['instante'] < 3 for e in self.eventos):
            return 'audio_ocupado'
        captura = captura_local_ativa()
        if captura is None:
            return 'estado_voz_desconhecido'
        return 'audio_ocupado' if captura else None

    async def impedimento_alerta(self, identificador):
        if identificador is not None and not await asyncio.to_thread(self.estado.ocorrencia_ativa, identificador):
            return 'cancelado'
        return self.impedimento_voz()

    @staticmethod
    async def encerrar_processo_alerta(processo):
        # Atua apenas no subprocesso criado por este alerta, jamais por nome/PID alheio.
        if processo.returncode is None:
            try:
                processo.kill()
            except ProcessLookupError:
                pass
        await processo.wait()

    async def tocar_alerta(self, identificador=None):
        if not self.executar_audio:
            return 'audio_desativado_no_teste'
        for _ in range(3):
            impedimento = await self.impedimento_alerta(identificador)
            if impedimento in ('cancelado', 'estado_voz_desconhecido'):
                return impedimento
            if impedimento:
                await asyncio.sleep(5)
                continue
            processo = await asyncio.create_subprocess_exec('/usr/bin/pactl', 'list', 'short', 'sink-inputs',
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            try:
                saida, _ = await asyncio.wait_for(processo.communicate(), 2)
            except TimeoutError:
                return 'falha_audio'
            finally:
                await self.encerrar_processo_alerta(processo)
            if processo.returncode != 0:
                return 'falha_audio'
            # O await do pactl e a leitura SQLite podem ter recebido cancelamento,
            # wake ou novo atestado. Revalidar antes de criar a reprodução.
            impedimento = await self.impedimento_alerta(identificador)
            if impedimento in ('cancelado', 'estado_voz_desconhecido'):
                return impedimento
            if not impedimento and not saida.strip():
                processo = await asyncio.create_subprocess_exec('/usr/bin/paplay',
                    '--device=alsa_output.pci-0000_00_1f.3.analog-stereo',
                    '/opt/luna/aurora-ponte-voz/wake_word_triggered.flac',
                    stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
                espera = asyncio.create_task(processo.wait())
                prazo = time.monotonic() + 5
                try:
                    while True:
                        # Inclui mudanças ocorridas durante a criação do subprocesso.
                        impedimento = await self.impedimento_alerta(identificador)
                        if impedimento:
                            return impedimento
                        if espera.done():
                            await espera
                            return 'reproduzido' if processo.returncode == 0 else 'falha_audio'
                        restante = prazo - time.monotonic()
                        if restante <= 0:
                            return 'falha_audio'
                        await asyncio.wait({espera}, timeout=min(0.1, restante))
                finally:
                    await self.encerrar_processo_alerta(processo)
                    await asyncio.gather(espera, return_exceptions=True)
            await asyncio.sleep(5)
        return 'audio_ocupado'


async def executar(diretorio, socket_local, sem_audio=False, habilitar_energia_homelab=False,
                   diretorio_cerebro=None, diretorio_backup_ha=None):
    os.umask(0o077)
    preparar_diretorio(diretorio)
    preparar_diretorio(Path(socket_local).parent)
    caminho = Path(socket_local)
    if caminho.exists() or caminho.is_symlink():
        if caminho.is_symlink() or not stat.S_ISSOCK(caminho.stat().st_mode) or caminho.stat().st_uid != os.getuid():
            raise ValueError('Socket existente não é seguro')
        # Recusa uma segunda instância; só remove socket comprovadamente obsoleto.
        tentativa = socket.socket(socket.AF_UNIX)
        try:
            tentativa.connect(str(caminho))
        except ConnectionRefusedError:
            caminho.unlink()
        else:
            raise ValueError('Broker já ativo')
        finally:
            tentativa.close()
    broker = BrokerLuna(diretorio, socket_local, executar_audio=not sem_audio,
                        habilitar_energia_homelab=habilitar_energia_homelab,
                        diretorio_cerebro=diretorio_cerebro, diretorio_backup_ha=diretorio_backup_ha)
    servidor = await asyncio.start_unix_server(broker.cliente, path=socket_local, limit=16384)
    caminho.chmod(0o600)
    encerrado = asyncio.Event()
    for sinal in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(sinal, encerrado.set)
    from .observador import observar_wake
    trabalhos = [asyncio.create_task(broker.coletar()), asyncio.create_task(broker.agenda()),
                asyncio.create_task(observar_wake(broker)), asyncio.create_task(broker.inventariar())]
    try:
        async with servidor:
            await encerrado.wait()
    finally:
        for trabalho in trabalhos:
            trabalho.cancel()
        await asyncio.gather(*trabalhos, return_exceptions=True)
        caminho.unlink(missing_ok=True)


if __name__ == '__main__':
    argumentos = argparse.ArgumentParser()
    argumentos.add_argument('--diretorio', default='/mnt/apps/config/luna')
    argumentos.add_argument('--socket', default='/mnt/apps/config/homeassistant/.luna-ipc/host.sock')
    argumentos.add_argument('--sem-audio', action='store_true')
    argumentos.add_argument('--habilitar-energia-homelab', action='store_true',
                            help='Ativar somente após autorização operacional e validação de logind')
    argumentos.add_argument('--diretorio-cerebro', default=None)
    argumentos.add_argument('--diretorio-backup-ha', default=None)
    opcoes = argumentos.parse_args()
    asyncio.run(executar(opcoes.diretorio, opcoes.socket, opcoes.sem_audio,
                         opcoes.habilitar_energia_homelab, opcoes.diretorio_cerebro,
                         opcoes.diretorio_backup_ha))
