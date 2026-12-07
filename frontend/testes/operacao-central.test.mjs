import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const pasta = await mkdtemp(join(tmpdir(), 'luna-operacao-teste-'));
await writeFile(join(pasta, 'package.json'), '{"type":"module"}');
for (const nome of ['operacao-central', 'dom']) {
  const fonte = await readFile(new URL(`../fontes/${nome}.ts`, import.meta.url), 'utf8');
  await writeFile(join(pasta, `${nome}.js`), ts.transpileModule(fonte, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText);
}
const { classificarColeta, classificarServico, resumirHost, derivarOperacao,
  agruparEventosOperacionais, formatarIdade, classificarPapelServico,
  agruparServicosPorPapel } = await import(pathToFileURL(join(pasta, 'operacao-central.js')));
after(() => rm(pasta, { recursive: true, force: true }));
const agora = Date.parse('2026-10-25T12:00:00Z');
const segundos = agora / 1000;
const snapshot = () => ({ disponivel: true, coletado_em: segundos, host: { coletado_em: segundos, cpu_pct: 0, ram_pct: 46, containers: [], servicos: [] },
  computadores: { pc_principal: { estado: 'online', atualizacao: 'atual', coletado_em: segundos, medidas: { cpu_pct: 12, ram_pct: 60, gpu_pct: 5 } } } });

test('coleta distingue ausente, inválida, antiga, falha e relógio futuro sem fabricar atualidade', () => {
  for (const valor of [undefined, null, 0, -1, NaN, 'inválido']) assert.equal(classificarColeta(valor, true, agora).estado, 'ausente');
  assert.equal(classificarColeta(segundos - 121, true, agora).estado, 'antiga');
  assert.equal(classificarColeta(segundos, false, agora).estado, 'falha');
  assert.equal(classificarColeta(segundos + 6, true, agora).estado, 'futura');
  assert.equal(classificarColeta(segundos, true, agora).confiavel, true);
  assert.equal(classificarColeta('2026-10-25T11:59:59Z', true, agora).idadeMs, 1000);
});

test('idade usa unidades honestas e não transforma ausência ou futuro em zero', () => {
  assert.equal(formatarIdade(null), 'Sem referência'); assert.equal(formatarIdade(-1), 'Sem referência');
  assert.equal(formatarIdade(0), 'Agora'); assert.equal(formatarIdade(59000), 'Há 59 s');
  assert.equal(formatarIdade(120000), 'Há 2 min'); assert.equal(formatarIdade(86400000), 'Há 1 d');
});

test('estado do container encerrado não permite inferir resultado ou falha', () => {
  const encerrado = classificarServico({ estado: 'exited', nome: 'tarefa-pontual' }, true);
  assert.equal(encerrado.tom, 'neutro'); assert.equal(encerrado.falhaConfirmada, false);
  assert.match(encerrado.detalhe, /Código de saída.*não são fornecidos/);
  const ativo = classificarServico({ estado: 'running' }, true);
  assert.equal(ativo.rotulo, 'Em execução'); assert.match(ativo.detalhe, /healthcheck não informado/);
});

test('healthcheck, falha systemd e timer são estados diferentes, inválidos se a coleta envelhecer', () => {
  assert.equal(classificarServico({ estado: 'running', saude: 'unhealthy' }, true).falhaConfirmada, true);
  assert.equal(classificarServico({ estado: 'failed' }, true, 'servico').falhaConfirmada, true);
  assert.equal(classificarServico({ estado: 'active', subestado: 'waiting' }, true, 'servico').rotulo, 'Aguardando horário');
  assert.equal(classificarServico({ estado: 'active', subestado: 'exited' }, true, 'servico').rotulo, 'Execução encerrada');
  assert.equal(classificarServico({ estado: 'inactive', subestado: 'dead' }, true, 'servico').falhaConfirmada, false);
  assert.equal(classificarServico({ estado: 'failed' }, false, 'servico').falhaConfirmada, false);
});

test('papel operacional reflete a arquitetura autorizada sem inferir legado pelo nome de teste', () => {
  assert.equal(classificarPapelServico({ nome: 'homeassistant' }).categoria, 'essencial');
  assert.equal(classificarPapelServico({ nome: 'jarvis-controller-staging' }).categoria, 'producao');
  assert.equal(classificarPapelServico({ nome: 'whisper' }).categoria, 'reserva');
  assert.equal(classificarPapelServico({ nome: 'piper' }).categoria, 'reserva');
  assert.equal(classificarPapelServico({ nome: 'portainer' }).categoria, 'infraestrutura');
  assert.equal(classificarPapelServico({ nome: 'aurora-satelite-fix-permissions-1' }).categoria, 'infraestrutura');
  for (const nome of ['jarvis-voz', 'jarvis-voz-rafael', 'jarvis-stt-teste', 'jarvis-cerebro-local', 'kokoro-aurora', 'wyoming-aurora', 'jarvis-avaliacao-conversao-cpu-03']) {
    assert.equal(classificarPapelServico({ nome }).categoria, 'legado', nome);
  }
  assert.equal(classificarPapelServico({ id: 'assistente', nome: 'Voz em Tempo Real' }).categoria, 'essencial');
  assert.equal(classificarPapelServico({ id: 'worker', nome: 'GPT-6 Luna / Worker' }).categoria, 'legado');
  assert.equal(classificarPapelServico({ nome: 'novo-servico-teste' }).categoria, 'nao-classificado');
});

test('agrupamento mantém cada serviço recebido e seu estado real sem criar catálogo ou ocultar legado ativo', () => {
  const recebidos = [{ nome: 'jarvis-voz', estado: 'running' }, { nome: 'piper', estado: 'running' },
    { nome: 'novo-servico-teste', estado: 'exited' }, { nome: 'homeassistant', estado: 'running' }];
  const original = structuredClone(recebidos), grupos = agruparServicosPorPapel(recebidos);
  assert.deepEqual(recebidos, original);
  assert.equal(grupos.reduce((total, grupo) => total + grupo.itens.length, 0), recebidos.length);
  assert.equal(grupos.find(grupo => grupo.categoria === 'legado').itens[0], recebidos[0]);
  assert.equal(grupos.find(grupo => grupo.categoria === 'legado').itens[0].estado, 'running');
  assert.deepEqual(agruparServicosPorPapel([]), []);
});

test('zero real é preservado, ausência não vira zero e coleta antiga não fornece números atuais', () => {
  const dados = snapshot();
  assert.equal(resumirHost(dados, 'homelab', agora).medidas.cpu_pct, 0);
  assert.equal(resumirHost(dados, 'homelab', agora).medidas.gpu_pct, null);
  dados.host.coletado_em = segundos - 121; dados.coletado_em = segundos - 121;
  const host = resumirHost(dados, 'homelab', agora);
  assert.equal(host.estado, 'antigo'); assert.equal(host.medidas.cpu_pct, null); assert.equal(host.dados.cpu_pct, 0);
  dados.disponivel = false;
  assert.equal(resumirHost(dados, 'homelab', agora).coleta.estado, 'falha');
});

test('timestamp agregado recente do Windows não revalida sensores individuais antigos ou ausentes', () => {
  const dados = snapshot(), pc = dados.computadores.pc_principal;
  pc.sensores = {
    cpu_pct: { estado: 'desatualizado', atualizado_em: segundos - 130 },
    ram_pct: { estado: 'atual', atualizado_em: segundos },
    gpu_pct: { estado: 'atual', atualizado_em: segundos - 130 },
  };
  const host = resumirHost(dados, 'pc_principal', agora);
  assert.equal(host.medidas.cpu_pct, null); assert.equal(host.medidas.ram_pct, 60); assert.equal(host.medidas.gpu_pct, null);
  assert.equal(host.rotulo, 'Online · leitura parcial');
  pc.estado = 'indisponivel';
  assert.equal(resumirHost(dados, 'pc_principal', agora).estado, 'indisponivel');
  assert.equal(resumirHost(dados, 'pc_principal', agora).medidas.ram_pct, null);
});

test('rede do HomeLab preserva somente taxas atuais válidas sem criar zero para ausência', () => {
  const dados = snapshot();
  dados.host.rede = [
    { interface: 'eth0', rx_bps: 0, tx_bps: 2048, campo_extra: 'não copiado' },
    { interface: 'eth1', rx_bps: -1, tx_bps: '2048' },
    { rx_bps: NaN },
  ];
  const redeOriginal = structuredClone(dados.host.rede);
  const host = resumirHost(dados, 'homelab', agora);
  assert.deepEqual(host.medidas.rede, [
    { interface: 'eth0', rx_bps: 0, tx_bps: 2048 },
    { interface: 'eth1', rx_bps: null, tx_bps: null },
    { interface: null, rx_bps: null, tx_bps: null },
  ]);
  dados.host.coletado_em = segundos - 121;
  assert.deepEqual(resumirHost(dados, 'homelab', agora).medidas.rede, []);
  assert.deepEqual(dados.host.rede, redeOriginal);
  dados.host.coletado_em = segundos; dados.disponivel = false;
  assert.deepEqual(resumirHost(dados, 'homelab', agora).medidas.rede, []);
});

test('estado operacional não depende da voz do navegador nem de sessões agregadas do Assistente', () => {
  const ctx = { dados: snapshot(), central: { luna: { conectada: false } }, conectada: true, centralRecebidaEm: agora, vozEstado: 'ouvindo' };
  let operacao = derivarOperacao(ctx, agora);
  assert.equal(operacao.estado, 'atual'); assert.equal(operacao.rotulo, 'Telemetria atual');
  assert.match(operacao.detalhe, /não comprova microfone ativo/);
  ctx.vozEstado = 'erro'; ctx.central.luna.conectada = true;
  assert.equal(derivarOperacao(ctx, agora).estado, 'atual');
  ctx.conectada = false; operacao = derivarOperacao(ctx, agora);
  assert.equal(operacao.estado, 'desconectado'); assert.equal(operacao.centralAtual, false);
  assert.equal(operacao.servidores.homelab.estado, 'indisponivel');
  assert.equal(operacao.servidores.homelab.medidas.cpu_pct, null);
  assert.equal(operacao.servidores.homelab.dados.cpu_pct, 0);
});

test('falha de serviço exige confirmação recente; central antiga e coleta ausente são explícitas', () => {
  const ctx = { dados: snapshot(), central: {}, conectada: true, centralRecebidaEm: agora };
  ctx.dados.host.containers = [{ estado: 'exited' }];
  assert.equal(derivarOperacao(ctx, agora).estado, 'atual');
  ctx.dados.host.containers.push({ estado: 'running', saude: 'unhealthy' });
  assert.equal(derivarOperacao(ctx, agora).falhasConfirmadas, 1);
  assert.equal(derivarOperacao(ctx, agora).estado, 'atencao');
  ctx.dados.host.containers = []; ctx.centralRecebidaEm = agora - 16000;
  assert.equal(derivarOperacao(ctx, agora).rotulo, 'Leitura parcial');
  ctx.dados = null;
  assert.equal(derivarOperacao(ctx, agora).estado, 'sem-dados');
});

test('coleta global atual não esconde computador sem confirmação ou com dados antigos', () => {
  const ctx = { dados: snapshot(), central: {}, conectada: true, centralRecebidaEm: agora };
  ctx.dados.computadores.pc_principal.estado = 'indisponivel';
  let operacao = derivarOperacao(ctx, agora);
  assert.equal(operacao.estado, 'atencao'); assert.equal(operacao.coleta.confiavel, true);
  assert.match(operacao.detalhe, /PC Principal sem confirmação atual/); assert.match(operacao.detalhe, /não comprova desligamento/);
  assert.equal(operacao.falhasConfirmadas, 0);
  ctx.dados.computadores.pc_principal.estado = 'online';
  ctx.dados.computadores.pc_principal.coletado_em = segundos - 121;
  operacao = derivarOperacao(ctx, agora);
  assert.equal(operacao.estado, 'atencao'); assert.equal(operacao.servidores.pc_principal.estado, 'antigo');
  assert.equal(operacao.servidores.pc_principal.medidas.cpu_pct, null);
});

test('agrupa somente repetições adjacentes correlacionáveis, retendo objetos e horários originais', () => {
  const registros = [
    { tipo: 'captura_iniciada', origem: 'satelite', sequencia: 1, instante: segundos - 10 },
    { tipo: 'captura_iniciada', origem: 'satelite', sequencia: 2, instante: segundos - 8 },
    { tipo: 'ociosa', origem: 'satelite', sequencia: 3, instante: segundos - 6 },
    { tipo: 'captura_iniciada', origem: 'satelite', sequencia: 4, instante: segundos - 4 },
  ];
  const original = structuredClone(registros), grupos = agruparEventosOperacionais(registros, agora);
  assert.deepEqual(registros, original); assert.equal(grupos.length, 3);
  const repetido = grupos.at(-1); assert.equal(repetido.quantidade, 2); assert.equal(repetido.registros[0], registros[0]);
  assert.equal(repetido.primeiro, agora - 10000); assert.equal(repetido.ultimo, agora - 8000);
  assert.equal(repetido.titulo, 'Entrada de áudio sinalizada');
  assert.match(repetido.origem, /Ponte Ubuntu/); assert.match(repetido.detalhe, /não identifica a sessão/);
});

test('evento ocioso do relay Assistente não é apresentado como atividade confirmada da ponte física', () => {
  const [grupo] = agruparEventosOperacionais([{ tipo: 'ociosa', origem: 'assistente', instante: segundos }], agora);
  assert.equal(grupo.origem, 'Assistente · servidor'); assert.equal(grupo.titulo, 'Estado ocioso sinalizado');
  assert.match(grupo.detalhe, /não identifica a sessão/);
});

test('não mistura origens, resultados diferentes, janelas distantes ou horários inválidos', () => {
  const registros = [
    { tipo: 'ociosa', origem: 'satelite', instante: segundos - 140 },
    { tipo: 'ociosa', origem: 'satelite', instante: segundos - 70 },
    { tipo: 'ociosa', origem: 'assistente', instante: segundos - 65 },
    { acao: 'operacao', resultado: 'falhou', instante: segundos - 60 },
    { acao: 'operacao', resultado: 'concluida', instante: segundos - 59 },
    { tipo: 'ociosa', origem: 'satelite' }, { tipo: 'ociosa', origem: 'satelite' },
  ];
  const grupos = agruparEventosOperacionais(registros, agora);
  assert.equal(grupos.length, registros.length);
  assert.equal(grupos.at(-1).ultimo, null);
});

test('eventos futuros, zero ou sem instante não sinalizam chegada recente', () => {
  const grupos = agruparEventosOperacionais([{ tipo: 'ociosa', instante: segundos + 1 }, { tipo: 'ociosa', instante: 0 }, { tipo: 'ociosa', instante: 'inválido' }], agora);
  assert.equal(grupos.length, 3); assert.equal(grupos.some(grupo => grupo.recente), false);
  assert.equal(grupos.filter(grupo => grupo.ultimo === null).length, 2);
});

test('incidentes têm título legível e severidade sem perder o registro persistido', () => {
  const registro = { id: 'incidente-1', codigo: 'cpu_alta', detalhe: 'Limiar ultrapassado', severidade: 'erro', instante: '2026-10-25T11:59:59Z' };
  const [grupo] = agruparEventosOperacionais([registro], agora);
  assert.equal(grupo.titulo, 'Cpu alta'); assert.equal(grupo.categoria, 'Incidente'); assert.equal(grupo.tom, 'erro');
  assert.equal(grupo.registros[0], registro); assert.equal(grupo.recente, true);
});
