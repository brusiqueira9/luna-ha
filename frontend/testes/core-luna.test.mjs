import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const fonte = await readFile(new URL('../fontes/core-luna.ts', import.meta.url), 'utf8');
const codigo = ts.transpileModule(fonte, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText.replaceAll('import(urlModulo())', 'globalThis.importarNucleoTeste()');
const { montarNucleoLuna } = await import(`data:text/javascript;base64,${Buffer.from(codigo).toString('base64')}`);

function ambiente() {
  const salvos = new Map();
  const definir = (nome, valor) => { salvos.set(nome, Object.getOwnPropertyDescriptor(globalThis, nome)); Object.defineProperty(globalThis, nome, { configurable: true, writable: true, value: valor }); };
  class Elemento extends EventTarget { dataset = {}; getRootNode() { return {}; } getBoundingClientRect() { return { width: 400 }; } }
  class Sombra {}
  const preferencia = new EventTarget(); preferencia.matches = false;
  const breakpoint = new EventTarget(); breakpoint.matches = true;
  let intersecao, redimensionar;
  definir('HTMLElement', Elemento); definir('ShadowRoot', Sombra);
  definir('window', { innerWidth: 1200 });
  definir('document', { createElement: () => ({ getContext: () => ({ getExtension: () => ({ loseContext() {} }) }) }) });
  definir('matchMedia', consulta => consulta.includes('reduced-motion') ? preferencia : breakpoint);
  definir('MutationObserver', class { constructor(callback) { this.callback = callback; } observe() {} disconnect() {} });
  definir('IntersectionObserver', class { constructor(callback) { intersecao = callback; } observe() {} disconnect() {} });
  definir('ResizeObserver', class { constructor(callback) { redimensionar = callback; } observe() {} disconnect() {} });
  const promessas = []; let montagens = 0, destruicoes = 0;
  definir('importarNucleoTeste', () => new Promise(resolve => promessas.push(() => resolve({ montarNucleoLuna() { montagens++; return { atualizar() {}, destruir() { destruicoes++; } }; } }))));
  const host = new Elemento();
  return { host, preferencia, breakpoint, intersecao: () => intersecao([{ isIntersecting: true }]), redimensionar: () => redimensionar?.(),
    resolver: () => { for (const resolver of promessas.splice(0)) resolver(); }, contagem: () => ({ montagens, destruicoes }),
    restaurar: () => { for (const [nome, descritor] of salvos) { if (descritor) Object.defineProperty(globalThis, nome, descritor); else delete globalThis[nome]; } } };
}
const turno = async () => { await Promise.resolve(); await Promise.resolve(); };

test('import obsoleto não libera trava de uma geração mais nova nem deixa canvas órfão', async () => {
  const a = ambiente(); const controle = montarNucleoLuna(a.host);
  try {
    a.intersecao(); a.preferencia.matches = true; a.preferencia.dispatchEvent(new Event('change'));
    a.preferencia.matches = false; a.preferencia.dispatchEvent(new Event('change'));
    a.resolver(); await turno(); a.intersecao(); a.resolver(); await turno();
    assert.equal(a.contagem().montagens, 1);
    controle.destruir(); assert.equal(a.contagem().destruicoes, 1);
  } finally { a.restaurar(); }
});

test('resize para mobile desmonta WebGL e retorno desktop permite uma única montagem', async () => {
  const a = ambiente(); const controle = montarNucleoLuna(a.host);
  try {
    a.intersecao(); a.resolver(); await turno();
    window.innerWidth = 390; a.breakpoint.matches = false; a.breakpoint.dispatchEvent(new Event('change')); a.redimensionar();
    assert.equal(a.contagem().destruicoes, 1);
    window.innerWidth = 1200; a.breakpoint.matches = true; a.breakpoint.dispatchEvent(new Event('change')); a.redimensionar(); a.resolver(); await turno();
    assert.equal(a.contagem().montagens, 2);
  } finally { controle.destruir(); a.restaurar(); }
});

test('memória aproximada baixa não veta um contexto WebGL disponível', async () => {
  const a = ambiente(), anterior = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { deviceMemory: 2 } });
  const controle = montarNucleoLuna(a.host);
  try { a.intersecao(); a.resolver(); await turno(); assert.equal(a.contagem().montagens, 1); }
  finally { controle.destruir(); if (anterior) Object.defineProperty(globalThis, 'navigator', anterior); else delete globalThis.navigator; a.restaurar(); }
});

test('aceita WebGL disponibilizado pelo navegador sem exigir ausência de ressalva de desempenho', async () => {
  const a = ambiente();
  document.createElement = () => ({ getContext: (_tipo, opcoes) => opcoes?.failIfMajorPerformanceCaveat ? null : { getExtension: () => ({ loseContext() {} }) } });
  const controle = montarNucleoLuna(a.host);
  try { a.intersecao(); a.resolver(); await turno(); assert.equal(a.contagem().montagens, 1); }
  finally { controle.destruir(); a.restaurar(); }
});

test('WebGL indisponível é diagnosticado uma vez e tentativa explícita reavalia o suporte', async () => {
  const a = ambiente(); let disponivel = false, sondagens = 0;
  document.createElement = () => ({ getContext: () => { sondagens++; return disponivel ? { getExtension: () => ({ loseContext() {} }) } : null; } });
  const controle = montarNucleoLuna(a.host);
  try {
    a.intersecao(); a.redimensionar(); a.redimensionar();
    assert.equal(sondagens, 1); assert.equal(a.host.dataset.coreFallback, 'webgl-indisponivel');
    disponivel = true; a.host.dispatchEvent(new Event('luna-core-repetir')); a.resolver(); await turno();
    assert.equal(sondagens, 2); assert.equal(a.contagem().montagens, 1);
    controle.destruir(); a.host.dispatchEvent(new Event('luna-core-repetir')); assert.equal(sondagens, 2);
  } finally { controle.destruir(); a.restaurar(); }
});

test('tentativa explícita respeita preferência de movimento reduzido', async () => {
  const a = ambiente(); a.preferencia.matches = true; const controle = montarNucleoLuna(a.host);
  try {
    a.intersecao(); a.host.dispatchEvent(new Event('luna-core-repetir')); a.resolver(); await turno();
    assert.equal(a.contagem().montagens, 0); assert.equal(a.host.dataset.coreFallback, 'movimento-reduzido');
    a.preferencia.matches = false; a.preferencia.dispatchEvent(new Event('change')); a.resolver(); await turno();
    assert.equal(a.contagem().montagens, 1);
  } finally { controle.destruir(); a.restaurar(); }
});

test('tentativa após falha gráfica descarta a instância antes de montar outra', async () => {
  const a = ambiente(); const controle = montarNucleoLuna(a.host);
  try {
    a.intersecao(); a.resolver(); await turno();
    a.host.dataset.coreRenderer = 'fallback'; a.host.dataset.coreFallback = 'contexto-perdido';
    a.host.dispatchEvent(new Event('luna-core-repetir')); a.resolver(); await turno();
    assert.deepEqual(a.contagem(), { montagens: 2, destruicoes: 1 });
  } finally { controle.destruir(); a.restaurar(); }
});
