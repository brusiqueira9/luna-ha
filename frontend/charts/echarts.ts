import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { ECharts, EChartsOption } from 'echarts';
import { instante, numero } from '../fontes/dom.js';
import type { Registro } from '../fontes/tipos.js';

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, SVGRenderer]);

function pontos(amostras: Registro[], campo: string): [number, number | null][] {
  const resultado: [number, number | null][] = [];
  for (const amostra of amostras) {
    const tempo = instante(amostra.coletado_em ?? amostra.instante);
    const valor = numero(amostra[campo]);
    if (tempo !== null) resultado.push([tempo, valor !== null && valor >= 0 && valor <= 100 ? valor : null]);
  }
  return resultado.sort((a, b) => a[0] - b[0]);
}

function opcoes(amostras: Registro[]): EChartsOption {
  return {
    animation: true,
    animationDuration: 420,
    animationDurationUpdate: 680,
    animationEasingUpdate: 'cubicOut',
    backgroundColor: 'transparent',
    color: ['#35e8ff', '#61e8ad'],
    grid: { left: 42, right: 16, top: 34, bottom: 34 },
    legend: { top: 0, right: 0, textStyle: { color: '#a9c0d7', fontSize: 10 } },
    tooltip: { trigger: 'axis', valueFormatter: (valor: unknown) => valor === null ? 'Sem leitura' : `${Number(valor).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` },
    xAxis: { type: 'time', axisLabel: { color: '#8ca4be', fontSize: 9 }, axisLine: { lineStyle: { color: '#26435d' } }, splitLine: { lineStyle: { color: '#173149' } } },
    yAxis: { type: 'value', min: 0, max: 100, axisLabel: { color: '#8ca4be', fontSize: 9, formatter: '{value}%' }, axisLine: { lineStyle: { color: '#26435d' } }, splitLine: { lineStyle: { color: '#173149' } } },
    series: [
      { name: 'CPU', type: 'line', showSymbol: false, connectNulls: false, smooth: 0.15, data: pontos(amostras, 'cpu_pct') },
      { name: 'RAM', type: 'line', showSymbol: false, connectNulls: false, smooth: 0.15, data: pontos(amostras, 'ram_pct') },
    ],
  };
}

export function montarTelemetria(host: HTMLElement, amostras: Registro[]): { atualizar(amostras: Registro[]): void; destruir(): void } {
  const grafico: ECharts = echarts.init(host, undefined, { renderer: 'svg' });
  let ativo = true;
  const redimensionar = (): void => { if (ativo) grafico.resize(); };
  const limparSeRemovido = (): void => { if (!host.isConnected) destruir(); };
  const observador = new MutationObserver(limparSeRemovido);
  observador.observe(host.getRootNode(), { childList: true, subtree: true });
  window.addEventListener('resize', redimensionar, { passive: true });
  const renderizar = (dados: Registro[]): void => { grafico.setOption(opcoes(dados), true); };
  renderizar(amostras);
  function destruir(): void {
    if (!ativo) return;
    ativo = false; observador.disconnect(); window.removeEventListener('resize', redimensionar); grafico.dispose();
  }
  return { atualizar: renderizar, destruir };
}
