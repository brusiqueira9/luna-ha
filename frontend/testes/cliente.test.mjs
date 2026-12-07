import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const pasta = await mkdtemp(join(tmpdir(), 'luna-cliente-teste-'));
await writeFile(join(pasta, 'package.json'), '{"type":"module"}');
for (const nome of ['cliente', 'dom']) {
  const fonte = await readFile(new URL(`../fontes/${nome}.ts`, import.meta.url), 'utf8');
  await writeFile(join(pasta, `${nome}.js`), ts.transpileModule(fonte, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText);
}
const { ClienteLuna } = await import(pathToFileURL(join(pasta, 'cliente.js')));
after(() => rm(pasta, { recursive: true, force: true }));
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const assentar = () => new Promise(resolve => setImmediate(resolve));
const central = () => ({ luna: {}, midia: {}, casa: {}, capacidades: {}, operacao_pendente: false });
const plataforma = () => ({ disponivel: true, host: {}, computadores: {}, energia: {}, permissoes: {}, operacional: {}, eventos: [] });
const estados = () => ({ verificado_em: new Date().toISOString(), servicos: [{ id: 'assistente', nome: 'Voz em Tempo Real', disponivel: true, detalhe: 'Chave configurada; conexão sob demanda' }], recursos: {} });
const padrao = pedido => pedido.type.endsWith('/estado') ? estados() : pedido.type.endsWith('/central') ? central() : plataforma();
function deferido() {
  let resolver, rejeitar;
  const promessa = new Promise((resolve, reject) => { resolver = resolve; rejeitar = reject; });
  return { promessa, resolver, rejeitar };
}
async function preparar() {
  const pedidos = [];
  const cliente = new ClienteLuna(() => {});
  const contexto = {
    cliente, pedidos,
    tratar: padrao,
  };
  contexto.hass = { user: { id: 'administrador', is_admin: true }, connection: { connected: true }, states: {},
    callWS(pedido) { pedidos.push(pedido); return Promise.resolve(contexto.tratar(pedido)); } };
  cliente.definirHass(contexto.hass);
  await assentar();
  assert.equal(cliente.bloqueada, false);
  return contexto;
}

test('consultas simultâneas são deduplicadas e atualizar aguarda o resultado em voo', async () => {
  const { cliente, pedidos, ...resto } = await preparar();
  const espera = deferido();
  resto.hass.callWS = pedido => { pedidos.push(pedido); return espera.promessa; };
  const antes = pedidos.length;
  const primeira = cliente.atualizar();
  let terminou = false;
  const segunda = cliente.atualizar().then(() => { terminou = true; });
  await assentar();
  assert.equal(pedidos.length - antes, 3);
  assert.equal(terminou, false);
  espera.resolver({ ...plataforma(), ...central(), ...estados() }); await Promise.all([primeira, segunda]);
  cliente.destruir();
});

test('queda na mesma conexão invalida respostas pendentes e a retomada consulta novamente', async () => {
  const contexto = await preparar(); const { cliente, hass } = contexto;
  const espera = deferido(); contexto.tratar = () => espera.promessa;
  const pendente = cliente.atualizar(); await assentar();
  hass.connection.connected = false; cliente.definirHass(hass);
  espera.resolver({ ...plataforma(), ...central(), ...estados() }); await pendente;
  assert.equal(cliente.central, null);
  assert.equal(cliente.bloqueada, true);
  contexto.tratar = padrao;
  hass.connection.connected = true; cliente.definirHass(hass); await assentar();
  assert.notEqual(cliente.central, null);
  assert.equal(cliente.bloqueada, false);
  cliente.destruir();
});

test('revogar permissão administrativa descarta leituras privadas', async () => {
  const { cliente, hass } = await preparar();
  cliente.historico = [{ cpu_pct: 20 }];
  hass.user.is_admin = false; cliente.definirHass(hass);
  assert.equal(cliente.central, null); assert.equal(cliente.dados, null);
  assert.deepEqual(cliente.historico, []); assert.equal(cliente.bloqueada, true);
  cliente.destruir();
});

test('erros de uma consulta não são apagados pelo sucesso da outra e conferir não libera', async () => {
  const contexto = await preparar(); const { cliente } = contexto;
  contexto.tratar = pedido => {
    if (pedido.type.endsWith('/estado')) return estados();
    if (pedido.acao !== 'consultar') throw new Error('Transporte interrompido');
    return pedido.type.endsWith('/central') ? central() : Promise.reject(new Error('HomeLab indisponível'));
  };
  await assert.rejects(cliente.comando('central', 'luz', { operacao: 'ligar' }));
  await assentar(); await cliente.conferir();
  assert.match(cliente.erro, /HomeLab/); assert.equal(cliente.bloqueada, true);
  contexto.tratar = padrao;
  await cliente.conferir(); assert.equal(cliente.erro, ''); assert.equal(cliente.bloqueada, false);
  cliente.destruir();
});

test('callWS que lança sincronamente libera o transporte e exige conferência', async () => {
  const contexto = await preparar(); const { cliente, hass } = contexto;
  const original = hass.callWS;
  hass.callWS = pedido => { if (pedido.acao !== 'consultar' && !pedido.type.endsWith('/estado')) throw new Error('Falha síncrona'); return original(pedido); };
  await assert.rejects(cliente.comando('central', 'luz', { operacao: 'ligar' }), /Falha síncrona/);
  await assentar();
  hass.callWS = original; await cliente.conferir();
  assert.equal(cliente.bloqueada, false);
  cliente.destruir();
});

test('timeout não libera transporte ainda pendente nem repete o comando', async t => {
  const contexto = await preparar(); const { cliente, pedidos } = contexto;
  const espera = deferido();
  contexto.tratar = pedido => pedido.acao === 'consultar' || pedido.type.endsWith('/estado') ? padrao(pedido) : espera.promessa;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const comando = cliente.comando('central', 'luz', { operacao: 'ligar' });
  const rejeicao = assert.rejects(comando, /Prazo encerrado/);
  await assentar();
  await assert.rejects(cliente.comando('central', 'luz', { operacao: 'ligar' }));
  t.mock.timers.tick(115001); await rejeicao;
  await cliente.conferir(); assert.equal(cliente.bloqueada, true);
  assert.equal(pedidos.filter(pedido => pedido.acao === 'luz').length, 1);
  espera.resolver({ estado: 'concluido' }); await assentar();
  assert.equal(cliente.bloqueada, true);
  await cliente.conferir(); assert.equal(cliente.bloqueada, false);
  cliente.destruir();
});

test('resposta de histórico de outra época é ignorada', async () => {
  const contexto = await preparar(); const { cliente, hass } = contexto;
  const espera = deferido(); contexto.tratar = () => espera.promessa;
  const historico = cliente.carregarHistorico(24); await assentar();
  cliente.definirHass({ ...hass, user: { id: 'outro-administrador', is_admin: true }, connection: { connected: true } });
  espera.resolver({ amostras: [{ cpu_pct: 70 }] }); await historico;
  assert.deepEqual(cliente.historico, []);
  cliente.destruir();
});

test('seleção rápida do histórico não mostra o período anterior sob a nova seleção', async () => {
  const contexto = await preparar(); const { cliente, pedidos } = contexto;
  const primeira = deferido();
  contexto.tratar = pedido => pedido.dados.horas === 1 ? primeira.promessa : { amostras: [{ periodo: pedido.dados.horas }] };
  const antes = pedidos.length;
  const consulta1 = cliente.carregarHistorico(1); await assentar();
  const consulta24 = cliente.carregarHistorico(24);
  const consulta168 = cliente.carregarHistorico(168);
  primeira.resolver({ amostras: [{ periodo: 1 }] });
  await Promise.all([consulta1, consulta24, consulta168]);
  assert.deepEqual(cliente.historico, [{ periodo: 168 }]);
  assert.deepEqual(pedidos.slice(antes).map(item => item.dados.horas), [1, 168]);
  cliente.destruir();
});

test('payload central inválido não desbloqueia operações', async () => {
  const contexto = await preparar();
  contexto.tratar = pedido => pedido.type.endsWith('/central') ? [] : padrao(pedido);
  await contexto.cliente.atualizar();
  assert.equal(contexto.cliente.central, null); assert.equal(contexto.cliente.bloqueada, true);
  contexto.cliente.destruir();
});

test('consulta a saúde na carga inicial e no refresh usando o contrato existente sem parâmetros', async () => {
  const { cliente, pedidos } = await preparar();
  assert.equal(cliente.estados.servicos[0].id, 'assistente');
  assert.deepEqual(pedidos.filter(pedido => pedido.type.endsWith('/estado')), [{ type: 'aurora_conversa/estado' }]);
  await cliente.atualizar();
  assert.equal(pedidos.filter(pedido => pedido.type.endsWith('/estado')).length, 2);
  cliente.destruir();
});

test('saúde é consultada a cada 30 segundos e leituras simultâneas não se sobrepõem', async t => {
  const contexto = await preparar(); const { cliente, pedidos } = contexto;
  t.after(() => cliente.destruir());
  const espera = deferido();
  contexto.tratar = pedido => pedido.type.endsWith('/estado') ? espera.promessa : padrao(pedido);
  t.mock.timers.enable({ apis: ['setInterval'] });
  cliente.iniciar(); t.mock.timers.tick(30000); await assentar();
  t.mock.timers.tick(30000); await assentar();
  assert.equal(pedidos.filter(pedido => pedido.type.endsWith('/estado')).length, 2);
  espera.resolver(estados()); await assentar();
  t.mock.timers.tick(30000); await assentar();
  assert.equal(pedidos.filter(pedido => pedido.type.endsWith('/estado')).length, 3);
});

test('falha na saúde tem erro independente e não impede conferência das duas integrações essenciais', async () => {
  const contexto = await preparar(); const { cliente } = contexto;
  contexto.tratar = pedido => {
    if (pedido.type.endsWith('/estado')) return Promise.reject(new Error('Sonda indisponível'));
    if (pedido.acao !== 'consultar') return Promise.reject(new Error('Comando incerto'));
    return padrao(pedido);
  };
  await assert.rejects(cliente.comando('central', 'luz', { operacao: 'ligar' })); await assentar();
  await cliente.conferir();
  assert.equal(cliente.estados, null); assert.match(cliente.erro, /saúde/);
  assert.equal(cliente.bloqueada, false);
  contexto.tratar = padrao; await cliente.atualizar();
  assert.equal(cliente.erro, ''); assert.notEqual(cliente.estados, null);
  cliente.destruir();
});

test('saúde de uma conexão anterior é descartada e timestamp inválido não é aceito', async () => {
  const contexto = await preparar(); const { cliente, hass } = contexto;
  const espera = deferido(); contexto.tratar = pedido => pedido.type.endsWith('/estado') ? espera.promessa : padrao(pedido);
  const consulta = cliente.atualizar(); await assentar();
  hass.connection.connected = false; cliente.definirHass(hass);
  espera.resolver(estados()); await consulta; assert.equal(cliente.estados, null);
  contexto.tratar = pedido => pedido.type.endsWith('/estado') ? { verificado_em: 'inválido', servicos: [] } : padrao(pedido);
  hass.connection.connected = true; cliente.definirHass(hass); await assentar();
  assert.equal(cliente.estados, null); assert.match(cliente.erro, /saúde/);
  cliente.destruir();
});
