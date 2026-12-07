"""Observa somente a wake word existente; não captura áudio ou envia comandos LVA."""

import asyncio
import json
import time


async def observar_wake(broker):
    try:
        from websockets.asyncio.client import connect
    except ImportError:
        await asyncio.to_thread(broker.estado.registrar_incidente, 'observador_indisponivel',
                                'Eventos da wake word indisponíveis; captura existente preservada.')
        return
    espera = 3
    while True:
        try:
            async with connect('ws://127.0.0.1:6055', open_timeout=3, max_size=16384) as conexao:
                espera = 3
                async for quadro in conexao:
                    dados = json.loads(quadro)
                    if dados.get('event') == 'wake_word_detected':
                        await broker.tratar({'acao': 'evento', 'sessao': 'observador-local',
                            'dados': {'tipo': 'wake_detectada', 'origem': 'satelite'}})
        except asyncio.CancelledError:
            raise
        except Exception:
            # Backoff limitado, sem reiniciar o satélite e sem segunda captura.
            await asyncio.sleep(espera)
            espera = min(60, espera * 2)
