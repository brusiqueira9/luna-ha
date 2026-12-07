import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

// Motores e áudio exclusivamente isolados neste teste; nenhum acesso ao HA.
const pasta = await mkdtemp(join(tmpdir(), 'luna-voz-teste-'));
await mkdir(join(pasta, 'central'));
await writeFile(join(pasta, 'package.json'), '{"type":"module"}');
const fonte = await readFile(new URL('../fontes/voz.ts', import.meta.url), 'utf8');
await writeFile(join(pasta, 'central', 'voz.js'), ts.transpileModule(fonte, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText);
const motor = `export class Motor {
  static instancias = [];
  encerrada = false; capturando = false;
  reproducao = { fontes: new Set(), definirSom() {} };
  constructor(hass, ...args) { this.evento = args.at(-1); this.constructor.instancias.push(this); }
  iniciar() { return new Promise((resolver, rejeitar) => { this.resolver = resolver; this.rejeitar = rejeitar; }); }
  emitir(evento) { this.evento(evento); }
  concluir() { this.encerrada = true; this.resolver(); }
  falhar() { this.encerrada = true; this.rejeitar(new Error('Falha de teste sanitizada.')); }
  interromper() { this.encerrada = true; this.resolver?.(); }
}`;
await writeFile(join(pasta, 'sessao-assistente.js'), `${motor}\nexport class SessaoAssistente extends Motor { static instancias = []; }`);
await writeFile(join(pasta, 'sessao-assist.js'), `${motor}
  export class SessaoAssist extends Motor { static instancias = []; }
  export const buscarPipeline = async () => { throw new Error('Pipeline Assist não autorizada neste teste'); };
  export const extrairResposta = saida => ({ texto: saida?.response?.speech?.plain?.speech, conversa: saida?.conversation_id, erro: saida?.response?.response_type === 'error' });
  export function comPrazo(promessa, prazo, mensagem) {
    let temporizador;
    return Promise.race([promessa, new Promise((_, rejeitar) => { temporizador = setTimeout(() => rejeitar(new Error(mensagem)), prazo); })]).finally(() => clearTimeout(temporizador));
  }`);
await writeFile(join(pasta, 'audio-presenca.js'), 'export class PresencaAudio { async preparar() {} destruir() {} }');
const { ControladorVoz } = await import(pathToFileURL(join(pasta, 'central', 'voz.js')));
const { SessaoAssistente } = await import(pathToFileURL(join(pasta, 'sessao-assistente.js')));
after(() => rm(pasta, { recursive: true, force: true }));

function contexto() {
  const atributos = new Map();
  const audio = {
    paused: true, onplaying: null, onended: null, onpause: null, onerror: null,
    bloquear: true,
    get src() { return atributos.get('src'); }, set src(valor) { atributos.set('src', valor); },
    getAttribute(chave) { return atributos.get(chave); }, removeAttribute(chave) { atributos.delete(chave); },
    pause() { this.paused = true; this.onpause?.(); }, load() {},
    async play() { if (this.bloquear) throw new Error('Bloqueado pelo navegador'); this.paused = false; this.onplaying?.(); },
  };
  globalThis.document = { createElement: () => audio };
  globalThis.location = { origin: 'https://luna.local' };
  const estados = [], mensagens = [], eventos = [];
  const voz = new ControladorVoz({
    aoEstado: (estado, detalhe) => estados.push({ estado, detalhe }),
    aoMensagens: valor => mensagens.push(valor), aoEvento: valor => eventos.push(valor),
  });
  const pedidos = [];
  const hass = { user: { id: 'usuario-1', is_admin: true }, connection: { connected: true }, states: {},
    callWS: pedido => new Promise((resolver, rejeitar) => pedidos.push({ pedido, resolver, rejeitar })) };
  voz.atualizar(hass);
  return { voz, hass, audio, estados, mensagens, eventos, pedidos };
}
const resposta = (conversa = 'conversa-do-teste') => ({ response: { response_type: 'action_done', speech: { plain: { speech: 'Resposta real do contrato de teste.' } } }, conversation_id: conversa });

test('trocar a conexão limpa a conversa privada mesmo com o mesmo usuário', async () => {
  const { voz, hass, pedidos } = contexto();
  const envio = voz.enviarTexto('Mensagem privada');
  await Promise.resolve(); pedidos[0].resolver(resposta()); await envio;
  assert.equal(voz.mensagens.length, 2);
  voz.atualizar({ ...hass, connection: { connected: true } });
  assert.deepEqual(voz.mensagens, []);
  voz.destruir();
});

test('uma atualização ordinária de hass preserva a falha da conversa', async () => {
  const { voz, hass, pedidos } = contexto();
  const envio = voz.enviarTexto('Olá');
  await Promise.resolve(); pedidos[0].rejeitar(new Error('Falha de teste sanitizada')); await envio;
  assert.equal(voz.estado, 'erro');
  voz.atualizar(hass);
  assert.equal(voz.estado, 'erro');
  voz.destruir();
});

test('texto usa somente Assistente e não consulta pipeline nem reproduz TTS externo', async () => {
  const { voz, hass, audio, pedidos } = contexto();
  const envio = voz.enviarTexto('Olá');
  await Promise.resolve();
  assert.deepEqual(pedidos.map(item => item.pedido), [{ type: 'aurora_conversa/texto_assistente', texto: 'Olá' }]);
  pedidos[0].resolver(resposta()); await envio;
  voz.atualizar(hass);
  assert.equal(voz.audioPendente, false);
  assert.equal(audio.getAttribute('src'), undefined); assert.equal(audio.paused, true);
  assert.equal(voz.observacao.assistente, 'sem-sessao'); assert.equal(voz.observacao.microfone, 'desligado');
  assert.equal(voz.nivelAudio(), null); assert.equal(voz.mensagens.length, 2);
  assert.equal(voz.estado, 'disponivel');
  voz.destruir();
});

test('não repete o envio enquanto Assistente texto aguarda resposta e mantém contexto da aba', async () => {
  const { voz, pedidos } = contexto();
  const envio = voz.enviarTexto('Primeiro pedido');
  assert.equal(voz.emAndamento, true);
  await voz.enviarTexto('Segundo pedido');
  await voz.iniciar();
  assert.equal(pedidos.length, 1);
  pedidos[0].resolver(resposta()); await envio;
  assert.equal(voz.emAndamento, false);
  assert.equal(voz.mensagens.filter(item => item.autor === 'usuario').length, 1);
  const proximo = voz.enviarTexto('Próximo pedido'); await Promise.resolve();
  assert.equal(pedidos[1].pedido.conversation_id, 'conversa-do-teste');
  pedidos[1].resolver(resposta()); await proximo;
  voz.destruir();
});

test('limite de texto é explícito, sem truncar ou enviar mensagem acima de mil caracteres', async () => {
  const { voz, pedidos, eventos } = contexto();
  await voz.enviarTexto('x'.repeat(1001));
  assert.equal(pedidos.length, 0); assert.deepEqual(voz.mensagens, []);
  assert.match(eventos.at(-1).detalhe, /1\.000 caracteres.*não foi enviado/);
  const conteudo = 'x'.repeat(1000), envio = voz.enviarTexto(conteudo); await Promise.resolve();
  assert.equal(pedidos[0].pedido.texto, conteudo);
  pedidos[0].resolver(resposta()); await envio; voz.destruir();
});

test('parar antes do despacho impede chamada e trocar conexão ignora resposta antiga sem prender UI', async () => {
  const { voz, hass, pedidos } = contexto();
  let envio = voz.enviarTexto('Não deve sair'); voz.parar(); await envio;
  assert.equal(pedidos.length, 0); assert.equal(voz.emAndamento, false);
  envio = voz.enviarTexto('Pedido da conexão antiga'); await Promise.resolve();
  voz.atualizar({ ...hass, connection: { connected: true } }); await envio;
  assert.equal(voz.emAndamento, false); assert.deepEqual(voz.mensagens, []);
  pedidos[0].resolver(resposta('conversa-antiga')); await Promise.resolve();
  assert.deepEqual(voz.mensagens, []); assert.equal(voz.estado, 'disponivel');
  const novo = voz.enviarTexto('Pedido novo'); await Promise.resolve();
  assert.equal(pedidos[1].pedido.conversation_id, undefined);
  pedidos[1].resolver(resposta()); await novo; voz.destruir();
});

test('desmontagem e revogação administrativa descartam consulta de texto sem esperar a rede', async () => {
  const { voz, pedidos } = contexto(); const envio = voz.enviarTexto('Pedido privado'); await Promise.resolve();
  voz.destruir(); await envio; pedidos[0].resolver(resposta()); await Promise.resolve();
  assert.equal(voz.estado, 'inativa'); assert.deepEqual(voz.mensagens, []);
  const segundo = contexto(), pendente = segundo.voz.enviarTexto('Outro pedido privado'); await Promise.resolve();
  segundo.hass.user.is_admin = false; segundo.voz.atualizar(segundo.hass); await pendente;
  segundo.pedidos[0].resolver(resposta()); await Promise.resolve();
  assert.equal(segundo.voz.estado, 'inativa'); assert.equal(segundo.voz.emAndamento, false);
  assert.deepEqual(segundo.voz.mensagens, []); segundo.voz.destruir();
});

test('parar espera de texto não afirma cancelamento de ações enviadas nem aceita resposta tardia', async () => {
  const { voz, pedidos, eventos } = contexto(); const envio = voz.enviarTexto('Pedido enviado'); await Promise.resolve();
  voz.parar(); await envio;
  assert.equal(voz.emAndamento, false); assert.equal(eventos.at(-1).confirmado, false);
  assert.match(eventos.at(-1).detalhe, /não confirma o cancelamento.*Confira o resultado/);
  pedidos[0].resolver(resposta()); await Promise.resolve();
  assert.equal(voz.mensagens.length, 1); voz.destruir();
});

test('timeout Assistente texto libera estado, não repete ações e ignora resposta tardia', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { voz, pedidos, estados } = contexto();
  try {
    const envio = voz.enviarTexto('Pedido pendente'); await Promise.resolve();
    t.mock.timers.tick(100000); await envio;
    assert.equal(voz.emAndamento, false); assert.equal(voz.estado, 'erro'); assert.equal(pedidos.length, 1);
    assert.match(estados.at(-1).detalhe, /não será reenviado automaticamente/);
    pedidos[0].resolver(resposta()); await Promise.resolve();
    assert.equal(voz.mensagens.length, 1); assert.equal(voz.estado, 'erro');
  } finally { voz.destruir(); }
});

test('resposta de erro é legível e exceção síncrona do transporte libera o envio', async () => {
  const { voz, pedidos } = contexto(); const envio = voz.enviarTexto('Pedido'); await Promise.resolve();
  const erro = resposta(); erro.response.response_type = 'error'; pedidos[0].resolver(erro); await envio;
  assert.equal(voz.estado, 'erro'); assert.equal(voz.mensagens.at(-1).autor, 'luna');
  voz.destruir();
  const outro = contexto(); outro.hass.callWS = () => { throw new Error('Transporte indisponível'); };
  await outro.voz.enviarTexto('Pedido'); assert.equal(outro.voz.estado, 'erro'); assert.equal(outro.voz.emAndamento, false); outro.voz.destruir();
});

test('eventos reais de captura e reprodução definem o estado; eventos tardios são ignorados', async () => {
  const { voz, hass } = contexto();
  const inicio = voz.iniciar();
  const motor = SessaoAssistente.instancias.at(-1);
  assert.equal(voz.estado, 'conectando');
  motor.capturando = true; motor.emitir({ tipo: 'captura' });
  assert.equal(voz.estado, 'ouvindo');
  motor.emitir({ tipo: 'reproducao', falando: true });
  assert.equal(voz.estado, 'respondendo');
  voz.atualizar({ ...hass, connection: { connected: false } });
  await inicio;
  assert.equal(voz.estado, 'desconectada');
  motor.emitir({ tipo: 'transcricao', autor: 'aurora', texto: 'Resposta tardia' });
  motor.emitir({ tipo: 'reproducao', falando: true });
  assert.equal(voz.estado, 'desconectada');
  assert.deepEqual(voz.mensagens, []);
  voz.destruir();
});

const analisador = (valor = 128) => ({ fftSize: 256, context: { state: 'running' }, getByteTimeDomainData(buffer) { buffer.fill(valor); } });

test('RMS usa somente analisadores reais da sessão e distingue silêncio, som desligado e ausência', async () => {
  const { voz } = contexto();
  assert.equal(voz.nivelAudio(), null);
  const inicio = voz.iniciar(), motor = SessaoAssistente.instancias.at(-1);
  const entrada = analisador(); motor.capturando = true; motor.emitir({ tipo: 'captura', analisador: entrada });
  assert.equal(voz.observacao.microfone, 'ativo');
  assert.equal(voz.observacao.assistente, 'conectado');
  assert.equal(voz.nivelAudio(), 0);
  entrada.getByteTimeDomainData = buffer => buffer.fill(144);
  assert.equal(voz.nivelAudio(), .375);
  motor.emitir({ tipo: 'reproducao', falando: true, analisador: analisador(160) });
  assert.equal(voz.observacao.audio, 'saida'); assert.equal(voz.nivelAudio(), .75);
  voz.definirSom(false); assert.equal(voz.nivelAudio(), null);
  voz.definirSom(true); assert.equal(voz.nivelAudio(), .75);
  motor.emitir({ tipo: 'reproducao', falando: false }); assert.equal(voz.nivelAudio(), .375);
  voz.parar(); await inicio;
  assert.equal(voz.observacao.microfone, 'desligado'); assert.equal(voz.observacao.assistente, 'sem-sessao'); assert.equal(voz.nivelAudio(), null);
  voz.destruir();
});

test('ferramenta observada permanece em execução durante fim do áudio, interrupção e fim do turno', async () => {
  const { voz, eventos } = contexto(); const inicio = voz.iniciar(), motor = SessaoAssistente.instancias.at(-1);
  motor.capturando = true; motor.emitir({ tipo: 'captura' });
  motor.emitir({ tipo: 'acao', estado: 'executando', nome: 'consultar_estados' });
  for (const evento of [{ tipo: 'reproducao', falando: false }, { tipo: 'interrompido' }, { tipo: 'turno_concluido' }]) {
    motor.emitir(evento); assert.equal(voz.estado, 'ferramenta');
  }
  motor.emitir({ tipo: 'acao', estado: 'concluida', nome: 'consultar_estados', resultado: { confirmado: false, resposta: 'Resultado não confirmado' } });
  assert.equal(voz.estado, 'ouvindo'); assert.equal(eventos.at(-1).fase, 'concluida'); assert.equal(eventos.at(-1).confirmado, false);
  motor.falhar(); await inicio; assert.equal(voz.estado, 'erro'); assert.equal(voz.observacao.microfone, 'desligado'); assert.equal(voz.nivelAudio(), null);
  voz.destruir();
});

test('transcrições são agregadas por turno sem deduplicação artificial de palavras e ignoram callbacks antigos', async () => {
  const { voz, hass } = contexto(); const inicio = voz.iniciar(), motor = SessaoAssistente.instancias.at(-1);
  motor.capturando = true; motor.emitir({ tipo: 'captura' });
  for (const parte of ['sim ', 'sim']) motor.emitir({ tipo: 'transcricao', autor: 'usuario', texto: parte });
  assert.equal(voz.mensagens.length, 1); assert.equal(voz.mensagens[0].texto, 'sim sim');
  motor.emitir({ tipo: 'turno_concluido' }); motor.emitir({ tipo: 'transcricao', autor: 'usuario', texto: 'novo turno' });
  assert.equal(voz.mensagens.length, 2);
  voz.atualizar({ ...hass, connection: { connected: false } }); await inicio;
  voz.atualizar({ ...hass, connection: { connected: true } });
  assert.equal(voz.estado, 'disponivel'); assert.equal(voz.ativa, false); assert.equal(voz.observacao.microfone, 'desligado');
  motor.emitir({ tipo: 'acao', estado: 'executando', nome: 'consultar_estados' });
  assert.equal(voz.estado, 'disponivel'); assert.equal(voz.mensagens.length, 0);
  voz.destruir();
});

test('falha do Assistente texto não é apagada por um evento de áudio sem fonte', async () => {
  const { voz, audio, pedidos } = contexto(); const envio = voz.enviarTexto('Olá');
  await Promise.resolve(); pedidos[0].rejeitar(new Error('Falha observada no contrato isolado')); await envio;
  audio.onended(); assert.equal(voz.estado, 'erro'); assert.equal(voz.nivelAudio(), null);
  voz.destruir();
});

test('negação após prompt é observada novamente sem pedir novo acesso', async () => {
  const anterior = Object.getOwnPropertyDescriptor(navigator, 'permissions');
  let consultas = 0;
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => ({ state: ++consultas === 1 ? 'prompt' : 'denied' }) } });
  try {
    const { voz } = contexto(); const inicio = voz.iniciar(); const motor = SessaoAssistente.instancias.at(-1);
    await Promise.resolve(); motor.emitir({ tipo: 'fim' }); motor.falhar(); await inicio;
    assert.equal(voz.estado, 'erro'); assert.equal(voz.observacao.microfone, 'bloqueado'); assert.equal(consultas, 2);
    voz.destruir();
  } finally { if (anterior) Object.defineProperty(navigator, 'permissions', anterior); else delete navigator.permissions; }
});

test('resultado de outra ferramenta é preservado sem encerrar a execução pendente', async () => {
  const { voz, eventos } = contexto(); const inicio = voz.iniciar(), motor = SessaoAssistente.instancias.at(-1);
  motor.capturando = true; motor.emitir({ tipo: 'captura' });
  motor.emitir({ tipo: 'acao', estado: 'executando', nome: 'consultar_estados' });
  motor.emitir({ tipo: 'acao', estado: 'concluida', nome: 'energia_computadores', resultado: { confirmado: false, resposta: 'Revisão encerrada pelo contrato isolado.' } });
  assert.equal(voz.estado, 'ferramenta'); assert.equal(eventos.at(-1).titulo, 'Controle de energia');
  motor.emitir({ tipo: 'acao', estado: 'concluida', nome: 'consultar_estados', resultado: { confirmado: true } });
  assert.equal(voz.estado, 'ouvindo'); voz.parar(); await inicio; voz.destruir();
});

test('consulta de permissão pendente não prende o encerramento nem a falha da sessão', async () => {
  const anterior = Object.getOwnPropertyDescriptor(navigator, 'permissions');
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: () => new Promise(() => {}) } });
  const { voz } = contexto();
  try {
    const inicio = voz.iniciar(); const motor = SessaoAssistente.instancias.at(-1); motor.emitir({ tipo: 'fim' }); motor.falhar();
    const concluiu = await Promise.race([inicio.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 25))]);
    assert.equal(concluiu, true, 'observação opcional não pode bloquear a liberação da sessão');
    assert.equal(voz.estado, 'erro'); assert.equal(voz.emAndamento, false);
  } finally { voz.destruir(); if (anterior) Object.defineProperty(navigator, 'permissions', anterior); else delete navigator.permissions; }
});

test('revogar administração na mesma conexão encerra captura e contexto privado', async () => {
  const { voz, hass } = contexto(); const inicio = voz.iniciar(), motor = SessaoAssistente.instancias.at(-1);
  motor.capturando = true; motor.emitir({ tipo: 'captura' }); motor.emitir({ tipo: 'transcricao', autor: 'usuario', texto: 'Privado' });
  voz.atualizar({ ...hass, user: { ...hass.user, is_admin: false } });
  assert.equal(motor.encerrada, true); await inicio; assert.equal(voz.ativa, false); assert.equal(voz.observacao.microfone, 'desligado');
  assert.equal(voz.estado, 'inativa'); assert.deepEqual(voz.mensagens, []);
  await voz.iniciar(); assert.equal(voz.ativa, false); voz.destruir();
});

test('evento playing tardio não apaga falha já confirmada do Assistente texto', async () => {
  const { voz, audio, pedidos } = contexto(); const envio = voz.enviarTexto('Teste de falha sem áudio externo');
  await Promise.resolve(); pedidos[0].rejeitar(new Error('Falha observada')); await envio;
  audio.onplaying(); assert.equal(voz.estado, 'erro'); voz.destruir();
});

test('revogação administrativa in-place encerra captura e contexto privado', async () => {
  const { voz, hass } = contexto(); const inicio = voz.iniciar(), motor = SessaoAssistente.instancias.at(-1);
  try {
    motor.capturando = true; motor.emitir({ tipo: 'captura' });
    motor.emitir({ tipo: 'transcricao', autor: 'usuario', texto: 'Privado' });
    hass.user.is_admin = false; voz.atualizar(hass);
    assert.equal(motor.encerrada, true); await inicio;
    assert.equal(voz.estado, 'inativa'); assert.equal(voz.observacao.microfone, 'desligado');
    assert.deepEqual(voz.mensagens, []);
  } finally { voz.destruir(); await inicio; }
});

test('permissão concedida após bloqueio não mantém rótulo antigo após falha de rede', async () => {
  const anterior = Object.getOwnPropertyDescriptor(navigator, 'permissions');
  let consultas = 0;
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: () => {
    consultas++;
    return consultas === 3 ? new Promise(() => {}) : Promise.resolve({ state: consultas <= 2 ? 'denied' : 'granted' });
  } } });
  const { voz } = contexto();
  try {
    let inicio = voz.iniciar(); await Promise.resolve(); SessaoAssistente.instancias.at(-1).falhar(); await inicio;
    assert.equal(voz.observacao.microfone, 'bloqueado');
    inicio = voz.iniciar(); SessaoAssistente.instancias.at(-1).falhar(); await inicio;
    assert.equal(consultas, 4); assert.equal(voz.estado, 'erro');
    assert.equal(voz.observacao.microfone, 'indisponivel');
  } finally { voz.destruir(); if (anterior) Object.defineProperty(navigator, 'permissions', anterior); else delete navigator.permissions; }
});
