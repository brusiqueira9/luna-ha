import { el, instante, numero, formatarNumero, horario } from './dom.js';
import type { Registro } from './tipos.js';

export function segmentosHistorico(amostras: Registro[], campo: string): { tempo: number; valor: number }[][] {
  const recebidas = amostras.map(amostra => ({ tempo: instante(amostra.coletado_em ?? amostra.instante), valor: numero(amostra[campo]) }))
    .filter((ponto): ponto is { tempo: number; valor: number | null } => ponto.tempo !== null).sort((a, b) => a.tempo - b.tempo).slice(-480);
  const segmentos: { tempo: number; valor: number }[][] = [];
  let segmento: { tempo: number; valor: number }[] = [];
  for (const ponto of recebidas) {
    const anterior = segmento.at(-1);
    if (ponto.valor === null || (anterior && (ponto.tempo <= anterior.tempo || ponto.tempo - anterior.tempo > 1_800_000))) {
      if (segmento.length) segmentos.push(segmento); segmento = [];
    }
    if (ponto.valor !== null) segmento.push({ tempo: ponto.tempo, valor: ponto.valor });
  }
  if (segmento.length) segmentos.push(segmento);
  return segmentos;
}
export function graficoHistorico(amostras: Registro[], campo: 'cpu_pct' | 'ram_pct' | 'temp_cpu_c'): HTMLElement {
  const figura = el('figure', undefined, 'grafico');
  const nomes = { cpu_pct: 'Utilização da CPU', ram_pct: 'Utilização da memória', temp_cpu_c: 'Temperatura da CPU' };
  figura.append(el('figcaption', nomes[campo]));
  const segmentos = segmentosHistorico(amostras, campo), pontos = segmentos.flat();
  if (!pontos.length) { figura.append(el('p', 'Sem amostras para este período.', 'nota')); return figura; }
  const inicio = pontos[0]?.tempo ?? 0, fim = pontos.at(-1)?.tempo ?? inicio;
  const maximo = campo === 'temp_cpu_c' ? Math.max(100, ...pontos.map(ponto => ponto.valor)) : 100;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 680 170'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${nomes[campo]}, escala de 0 a ${maximo}, de ${horario(inicio)} a ${horario(fim)}.`);
  for (const fracao of [0, .5, 1]) {
    const linha = document.createElementNS(svg.namespaceURI, 'path'); linha.setAttribute('d', `M40 ${145 - fracao * 125}H670`); linha.setAttribute('class', 'grafico-grade'); svg.append(linha);
    const rotulo = document.createElementNS(svg.namespaceURI, 'text'); rotulo.setAttribute('x', '1'); rotulo.setAttribute('y', String(149 - fracao * 125)); rotulo.textContent = String(Math.round(fracao * maximo)); svg.append(rotulo);
  }
  for (const segmento of segmentos) {
    const linha = document.createElementNS(svg.namespaceURI, segmento.length === 1 ? 'circle' : 'polyline');
    const coordenadas = segmento.map(ponto => [40 + (ponto.tempo - inicio) / Math.max(1, fim - inicio) * 630, 145 - Math.max(0, Math.min(maximo, ponto.valor)) / maximo * 125]);
    if (segmento.length === 1) { linha.setAttribute('cx', String(coordenadas[0]?.[0])); linha.setAttribute('cy', String(coordenadas[0]?.[1])); linha.setAttribute('r', '3'); }
    else linha.setAttribute('points', coordenadas.map(ponto => ponto.join(',')).join(' '));
    linha.setAttribute('class', 'grafico-serie'); svg.append(linha);
  }
  const legenda = el('div', undefined, 'grafico-legenda'); legenda.append(el('span', horario(inicio)), el('span', `${pontos.length} amostras reais`), el('span', horario(fim)));
  figura.append(svg, legenda, el('p', `Última leitura: ${formatarNumero(pontos.at(-1)?.valor, campo === 'temp_cpu_c' ? ' °C' : '%')}`, 'nota')); return figura;
}
