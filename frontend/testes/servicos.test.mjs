/** Renderização isolada: registros de teste, sem conexão ou dados de produção. */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const pasta = await mkdtemp(join(tmpdir(), 'luna-servicos-teste-'));
await mkdir(join(pasta, 'telas'));
await writeFile(join(pasta, 'package.json'), '{"type":"module"}');
for (const nome of ['dom', 'operacao-central', 'telas/servicos']) {
  const fonte = await readFile(new URL(`../fontes/${nome}.ts`, import.meta.url), 'utf8');
  await writeFile(join(pasta, `${nome}.js`), ts.transpileModule(fonte, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText);
}
const { desenharServicos } = await import(pathToFileURL(join(pasta, 'telas/servicos.js')));
after(() => rm(pasta, { recursive: true, force: true }));

class Elemento {
  constructor(tag, namespaceURI) { this.tag = tag; this.namespaceURI = namespaceURI; this.children = []; this.dataset = {}; this.atributos = {}; this.texto = ''; }
  set textContent(valor) { this.texto = valor; this.children = []; }
  get textContent() { return this.texto + this.children.map(filho => filho.textContent).join(' '); }
  append(...filhos) { this.children.push(...filhos); }
  setAttribute(nome, valor) { this.atributos[nome] = valor; }
  addEventListener() {}
}
globalThis.document = { createElement: tag => new Elemento(tag), createElementNS: (namespaceURI, tag) => new Elemento(tag, namespaceURI) };
const todos = raiz => [raiz, ...raiz.children.flatMap(todos)];
const linha = (raiz, nome) => todos(raiz).find(no => no.tag === 'tr' && no.children[0]?.textContent.startsWith(nome));
const contexto = () => {
  const ctx = { conectada: true, centralRecebidaEm: Date.now(), central: null,
    dados: { disponivel: true, coletado_em: Date.now() / 1000, host: { containers: [], servicos: [] }, computadores: {}, permissoes: {}, operacional: {}, eventos: [] },
    acao: () => { throw new Error('Renderização não pode acionar operações'); }, avisar() {} };
  return ctx;
};

test('serviços distinguem health atual de health antigo de container parado e mantêm legado ativo visível', () => {
  const ctx = contexto();
  ctx.dados.host.containers = [{ nome: 'jarvis-voz', estado: 'exited', saude: 'unhealthy' },
    { nome: 'jarvis-cerebro-local', estado: 'running', saude: 'healthy' }, { nome: 'jellyfin', estado: 'running', saude: 'unhealthy' }];
  const raiz = desenharServicos(ctx), encerrado = linha(raiz, 'jarvis-voz');
  assert.match(encerrado.textContent, /Encerrado/);
  assert.match(encerrado.textContent, /Sem execução atual/);
  assert.doesNotMatch(encerrado.textContent, /Com falha/);
  assert.match(linha(raiz, 'jarvis-cerebro-local').textContent, /Saudável/);
  assert.match(linha(raiz, 'jellyfin').textContent, /Healthcheck falhou.*Com falha/);
  const legado = todos(raiz).find(no => no.dataset.categoriaServico === 'legado');
  assert.match(legado.textContent, /jarvis-voz/); assert.match(legado.textContent, /jarvis-cerebro-local/);
  assert.doesNotMatch(raiz.textContent, /Removido|Excluído/);
});

test('desconexão invalida estado e recursos, mesmo com timestamp recente, sem apagar inventário', () => {
  const ctx = contexto(); ctx.conectada = false;
  ctx.dados.host.containers = [{ nome: 'jarvis-voz', estado: 'running', saude: 'healthy', cpu_pct: 43.5, memoria_bytes: 1024 }];
  const raiz = desenharServicos(ctx), recebido = linha(raiz, 'jarvis-voz');
  assert.match(recebido.textContent, /Sem leitura atual/);
  assert.doesNotMatch(recebido.textContent, /Saudável|43,5|1 KiB/);
  assert.match(recebido.textContent, /Indisponível/);
});

test('reserva, timer e preparação concluída não viram provedores Assistente ou falhas artificiais', () => {
  const ctx = contexto();
  ctx.dados.host.containers = [{ nome: 'piper', estado: 'running' }, { nome: 'aurora-satelite-fix-permissions-1', estado: 'exited' }];
  ctx.dados.host.servicos = [{ nome: 'jbl-keepalive.timer', estado: 'active', subestado: 'waiting' }];
  const raiz = desenharServicos(ctx);
  assert.match(raiz.textContent, /Serviços em reserva/);
  assert.match(raiz.textContent, /não são a voz da Luna, que utiliza Assistente/);
  assert.match(raiz.textContent, /Aguardando horário/);
  assert.match(linha(raiz, 'aurora-satelite-fix-permissions-1').textContent, /Encerrado/);
});

test('agrupamento não amplia permissões e abrir tela não solicita operações', () => {
  const ctx = contexto();
  ctx.dados.host.containers = [{ nome: 'jarvis-voz', estado: 'running' }, { nome: 'jellyfin', estado: 'running' }];
  ctx.dados.permissoes.containers = ['jellyfin'];
  const raiz = desenharServicos(ctx);
  assert.match(linha(raiz, 'jarvis-voz').textContent, /Somente consulta/);
  const botoes = todos(raiz).filter(no => no.tag === 'button');
  assert.deepEqual(botoes.map(no => no.atributos['aria-label']), ['Iniciar jellyfin', 'Parar jellyfin', 'Reiniciar jellyfin']);
  ctx.conectada = false;
  assert.equal(todos(desenharServicos(ctx)).filter(no => no.tag === 'button').every(no => no.disabled), true);
});
