import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const fonte = await readFile(new URL('../fontes/core-luna.ts', import.meta.url), 'utf8');
const codigo = ts.transpileModule(fonte, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
const { normalizarEstadoNucleo } = await import(`data:text/javascript;base64,${Buffer.from(codigo).toString('base64')}`);
const inicial = { mode: 'idle', health: 'healthy', activityLevel: null, updatedAt: null };

test('perfil de sessão mantém objeto e sinal de áudio da Fase 3.1 intactos', () => {
  const estado = { ...inicial, mode: 'listening', lerNivelAudio: () => .5 };
  assert.equal(normalizarEstadoNucleo(estado), estado);
});

test('perfil operacional não aceita estados de voz, ferramenta nem analisador de sessão', () => {
  for (const mode of ['listening', 'speaking', 'processing', 'action', 'confirming']) {
    const estado = normalizarEstadoNucleo({ ...inicial, apresentacao: 'operacional', mode, activityLevel: .5, lerNivelAudio: () => { throw new Error('Áudio não pertence à operação'); } });
    assert.equal(estado.mode, 'idle'); assert.equal(estado.lerNivelAudio, undefined); assert.equal(estado.activityLevel, null);
  }
});

test('indisponibilidade e transporte conectando preservam significado operacional', () => {
  assert.equal(normalizarEstadoNucleo({ ...inicial, apresentacao: 'operacional', health: 'offline' }).mode, 'unavailable');
  assert.equal(normalizarEstadoNucleo({ ...inicial, apresentacao: 'operacional', mode: 'unavailable' }).mode, 'unavailable');
  assert.equal(normalizarEstadoNucleo({ ...inicial, apresentacao: 'operacional', mode: 'connecting' }).mode, 'connecting');
  assert.equal(normalizarEstadoNucleo({ ...inicial, apresentacao: 'operacional', health: 'degraded' }).mode, 'idle');
});

test('carga operacional só aceita fração real finita e mantém ausência como ausência', () => {
  for (const cargaOperacional of [undefined, null, NaN, Infinity, -1, 1.01]) {
    assert.equal(normalizarEstadoNucleo({ ...inicial, apresentacao: 'operacional', cargaOperacional }).cargaOperacional, null);
  }
  for (const cargaOperacional of [0, .72, 1]) {
    assert.equal(normalizarEstadoNucleo({ ...inicial, apresentacao: 'operacional', cargaOperacional }).cargaOperacional, cargaOperacional);
  }
});
