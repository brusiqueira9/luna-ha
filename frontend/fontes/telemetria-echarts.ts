import { instante, numero } from './dom.js';
import type { Registro } from './tipos.js';

interface ModuloEcharts {
  montarTelemetria(host: HTMLElement, amostras: Registro[]): { atualizar(amostras: Registro[]): void; destruir(): void };
}

export interface ControleTelemetria {
  destruir(): void;
}

function instantes(amostras: Registro[]): number[] {
  return amostras.map(amostra => instante(amostra.coletado_em ?? amostra.instante)).filter((valor): valor is number => valor !== null).sort((a, b) => a - b);
}

export function serieHistoricaSuficiente(amostras: Registro[]): boolean {
  const tempos = instantes(amostras);
  const primeiro = tempos[0];
  const ultimo = tempos.at(-1);
  return tempos.length >= 60 && primeiro !== undefined && ultimo !== undefined && ultimo - primeiro >= 15 * 60_000 && Date.now() - ultimo <= 90_000;
}

function urlModulo(): string { return new URL('./telemetria/echarts.js', import.meta.url).href; }

export function montarGraficoTelemetria(host: HTMLElement, amostras: Registro[], fallback: HTMLElement): ControleTelemetria {
  let cancelado = false;
  let controle: ReturnType<ModuloEcharts['montarTelemetria']> | undefined;
  host.dataset.renderer = 'fallback';
  fallback.hidden = false;
  if (!serieHistoricaSuficiente(amostras)) return { destruir: () => undefined };
  const carregar = async (): Promise<void> => {
    try {
      const modulo = await import(urlModulo()) as unknown as ModuloEcharts;
      if (cancelado || !host.isConnected) return;
      controle = modulo.montarTelemetria(host, amostras);
      host.dataset.renderer = 'echarts'; fallback.hidden = true;
    } catch { host.dataset.renderer = 'fallback'; }
  };
  void carregar();
  return {
    destruir(): void { cancelado = true; controle?.destruir(); controle = undefined; host.dataset.renderer = 'fallback'; fallback.hidden = false; },
  };
}

export function pontoValido(valor: unknown): number | null {
  const real = numero(valor);
  return real !== null && real >= 0 && real <= 100 ? real : null;
}
