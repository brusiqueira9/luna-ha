import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const pasta = await mkdtemp(join(tmpdir(), 'luna-graficos-teste-'));
await writeFile(join(pasta, 'package.json'), '{"type":"module"}');
for (const nome of ['graficos', 'dom']) {
  const fonte = await readFile(new URL(`../fontes/${nome}.ts`, import.meta.url), 'utf8');
  await writeFile(join(pasta, `${nome}.js`), ts.transpileModule(fonte, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText);
}
const { segmentosHistorico } = await import(pathToFileURL(join(pasta, 'graficos.js')));
after(() => rm(pasta, { recursive: true, force: true }));
const inicio = 1792796400;

test('histórico vazio não gera amostras', () => {
  assert.deepEqual(segmentosHistorico([], 'cpu_pct'), []);
});

test('valores ausentes e inválidos abrem lacuna sem substituir por zero', () => {
  const segmentos = segmentosHistorico([
    { coletado_em: inicio, cpu_pct: 0 }, { coletado_em: inicio + 60, cpu_pct: null },
    { coletado_em: inicio + 120, cpu_pct: 30 }, { coletado_em: inicio + 180, cpu_pct: '40' },
    { coletado_em: inicio + 240, cpu_pct: 20 }, { coletado_em: inicio + 300, cpu_pct: NaN },
    { coletado_em: inicio + 360, cpu_pct: 10 },
  ], 'cpu_pct');
  assert.deepEqual(segmentos.map(segmento => segmento.map(ponto => ponto.valor)), [[0], [30], [20], [10]]);
});

test('lacunas prolongadas e timestamps repetidos não recebem linha contínua', () => {
  const segmentos = segmentosHistorico([
    { instante: inicio, ram_pct: 20 }, { instante: inicio + 60, ram_pct: 25 },
    { instante: inicio + 4000, ram_pct: 30 }, { instante: inicio + 4000, ram_pct: 35 },
    { instante: inicio + 4060, ram_pct: 40 },
  ], 'ram_pct');
  assert.deepEqual(segmentos.map(segmento => segmento.map(ponto => ponto.valor)), [[20, 25], [30], [35, 40]]);
});

test('ordena instantes reais e ignora amostras sem timestamp válido', () => {
  const segmentos = segmentosHistorico([
    { coletado_em: inicio + 60, cpu_pct: 25 }, { coletado_em: 'inválido', cpu_pct: 99 },
    { cpu_pct: 88 }, { coletado_em: inicio, cpu_pct: 20 },
  ], 'cpu_pct');
  assert.deepEqual(segmentos, [[{ tempo: inicio * 1000, valor: 20 }, { tempo: (inicio + 60) * 1000, valor: 25 }]]);
});

test('limita desenho às 480 amostras mais recentes sem interpolação', () => {
  const amostras = Array.from({ length: 700 }, (_, indice) => ({ coletado_em: inicio + indice * 60, cpu_pct: indice % 100 }));
  const pontos = segmentosHistorico(amostras, 'cpu_pct').flat();
  assert.equal(pontos.length, 480);
  assert.deepEqual(pontos[0], { tempo: (inicio + 220 * 60) * 1000, valor: 20 });
  assert.deepEqual(pontos.at(-1), { tempo: (inicio + 699 * 60) * 1000, valor: 99 });
});
