import type { ContextoTela, Registro } from '../tipos.js';
import { botao, el, formatarNumero, horario, icone, instante, lista, numero, objeto, status, texto } from '../dom.js';
import { agruparEventosOperacionais, classificarPapelServico, classificarServico, derivarOperacao } from '../operacao-central.js';
import { carregarMovimentoOperacional } from '../core-luna.js';

type Operacao = ReturnType<typeof derivarOperacao>;
type Grupo = ReturnType<typeof agruparEventosOperacionais>[number];
const assinaturasGrupos = new WeakMap<HTMLDetailsElement, string>();
const CAMPOS_EVENTO = new Set(['tipo', 'origem', 'sequencia', 'titulo', 'nome', 'acao', 'codigo', 'detalhe', 'resultado', 'alvo', 'severidade']);
const camposPublicos = (registro: Registro): [string, unknown][] => Object.entries(registro).filter(([chave, valor]) => CAMPOS_EVENTO.has(chave) && ['string', 'number', 'boolean'].includes(typeof valor));

function tituloPainel(nome: string, detalhe?: string): HTMLElement {
  const cabecalho = el('header', undefined, 'mission-titulo'); cabecalho.append(el('h3', nome));
  if (detalhe) cabecalho.append(el('span', detalhe, 'telemetria-eyebrow'));
  return cabecalho;
}
function distintivo(nome: string, classe: string): HTMLElement {
  const elemento = el('span', undefined, classe); elemento.setAttribute('aria-hidden', 'true'); elemento.append(icone(nome)); return elemento;
}
function linhaSinal(nome: string, simbolo: string, papel: string): HTMLElement {
  const linha = el('div', undefined, 'mission-subsistema'); linha.dataset.papel = papel;
  linha.append(distintivo(simbolo, 'subsistema-icone'), el('span', nome, 'subsistema-nome'), status('Sem observação'), el('small', '', 'nota')); return linha;
}
function identidadeServico(nome: string): { nome: string; simbolo: string; papel: string; ordem: number } {
  if (/homeassistant|home.assistant/i.test(nome)) return { nome: 'Home Assistant', simbolo: 'casa', papel: 'casa', ordem: 0 };
  if (/n8n/i.test(nome)) return { nome: 'n8n', simbolo: 'automacao', papel: 'automacao', ordem: 1 };
  if (/aurora.*ponte|ponte.*voz/i.test(nome)) return { nome: 'Voz · Ubuntu', simbolo: 'microfone', papel: 'voz', ordem: 2 };
  if (/luna.host/i.test(nome)) return { nome: 'Luna Host', simbolo: 'processador', papel: 'infraestrutura', ordem: 3 };
  if (/jellyfin|kodi/i.test(nome)) return { nome: /kodi/i.test(nome) ? 'Kodi' : 'Jellyfin', simbolo: 'midia', papel: 'midia', ordem: 4 };
  if (/local_engine|assistente|worker/i.test(nome)) return { nome, simbolo: 'cerebro', papel: 'ia', ordem: 5 };
  if (/whisper|piper|kokoro|supertonic/i.test(nome)) return { nome, simbolo: 'microfone', papel: 'voz', ordem: 6 };
  if (/jbl.*keepalive/i.test(nome)) return { nome: 'Áudio · JBL', simbolo: 'automacao', papel: 'automacao', ordem: 7 };
  return { nome: nome.replace(/\.service$|\.timer$/g, ''), simbolo: 'servicos', papel: 'infraestrutura', ordem: 8 };
}
function mapaFontes(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg', svg = document.createElementNS(namespace, 'svg');
  svg.classList.add('mission-topologia'); svg.setAttribute('viewBox', '0 0 220 94'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Fontes observadas pela Luna; não representa teste de conectividade entre equipamentos.');
  const criar = (tag: string, atributos: Record<string, string>): SVGElement => { const no = document.createElementNS(namespace, tag); for (const [chave, valor] of Object.entries(atributos)) no.setAttribute(chave, valor); return no; };
  for (const [fonte, caminho] of [['web', 'M35 47H103'], ['homelab', 'M103 47L181 22'], ['windows', 'M103 47L181 74']]) {
    const linha = criar('path', { d: caminho!, 'data-fonte': fonte!, class: 'topologia-conexao' }); svg.append(linha);
  }
  for (const [fonte, nome, x, y] of [['web', 'Luna web', 35, 47], ['ha', 'HA', 103, 47], ['homelab', 'Ubuntu', 181, 22], ['windows', 'Windows', 181, 74]] as const) {
    const grupo = criar('g', { 'data-fonte': fonte, class: 'topologia-no', 'data-tom': 'neutro' });
    const ponto = criar('circle', { cx: String(x), cy: String(y), r: fonte === 'ha' ? '8' : '5' });
    const halo = criar('circle', { cx: String(x), cy: String(y), r: fonte === 'ha' ? '13' : '9', class: 'topologia-halo' });
    const rotulo = criar('text', { x: String(x), y: String(y + 20), 'text-anchor': 'middle' }); rotulo.textContent = nome;
    grupo.append(halo, ponto, rotulo); svg.append(grupo);
  }
  return svg;
}

/** Geometria estática para mobile, movimento reduzido e falha de WebGL; não representa áudio. */
function malhaReserva(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg', svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '-170 -120 340 240'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('mission-core-reserva');
  const forma = (nome: string, atributos: Record<string, string>): void => { const no = document.createElementNS(namespace, nome); for (const [chave, valor] of Object.entries(atributos)) no.setAttribute(chave, valor); svg.append(no); };
  const pontos = Array.from({ length: 96 }, (_, i) => { const y = 1 - i / 95 * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996323; return [Math.cos(a) * r * 96, y * 96, Math.sin(a) * r * 96]; });
  for (let i = 0; i < pontos.length; i++) for (let j = i + 1; j < pontos.length; j++) {
    const a = pontos[i]!, b = pontos[j]!;
    if (Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) < 42) forma('path', { d: `M${a[0]},${a[1]}L${b[0]},${b[1]}`, opacity: a[2]! + b[2]! > 0 ? '.48' : '.12', 'stroke-width': '.55' });
  }
  forma('circle', { r: '96', opacity: '.45', 'stroke-width': '.7' });
  for (const [raio, altura, rotacao] of [[151, 32, -9], [140, 25, 20], [122, 40, -31]]) forma('ellipse', { rx: String(raio), ry: String(altura), opacity: '.25', 'stroke-width': '.6', transform: `rotate(${rotacao})` });
  for (let i = 0; i < 6; i++) forma('ellipse', { cx: '0', cy: '104', rx: String(78 + i * 10), ry: String(3 + i), opacity: '.14', 'stroke-width': '.5' });
  for (const i of [13, 28, 43, 61, 78]) { const ponto = pontos[i]!; forma('circle', { cx: String(ponto[0]), cy: String(ponto[1]), r: '1.5', fill: '#b7f5ff', stroke: 'none', opacity: '.72' }); }
  return svg;
}
function atualizarSinal(linha: HTMLElement, valor: string, detalhe: string, tom: 'ok' | 'alerta' | 'erro' | 'neutro'): void {
  const indicador = linha.querySelector<HTMLElement>('.status')!; indicador.textContent = valor; indicador.className = `status status-${tom}`;
  linha.querySelector('small')!.textContent = detalhe; linha.dataset.tom = tom; linha.title = detalhe;
}
function tempo(valor: unknown): HTMLTimeElement {
  const data = instante(valor), valida = data !== null && data > 0;
  const elemento = el('time', valida ? horario(data) : 'Sem horário');
  if (valida) { elemento.dateTime = new Date(data).toISOString(); elemento.title = new Date(data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }); }
  return elemento;
}
function registroOriginal(registro: Registro): HTMLElement {
  const item = el('li', undefined, 'mission-registro'); item.append(tempo(registro.instante ?? registro.quando ?? registro.ultima_execucao));
  item.append(el('p', camposPublicos(registro).map(([chave, valor]) => `${chave}: ${String(valor)}`).join(' · '), 'nota')); return item;
}
/** Grupos e foco persistem nos polls; todos os registros recebidos continuam nos detalhes. */
function atualizarGrupos(destino: HTMLElement, grupos: Grupo[], vazio: string): void {
  const existentes = new Map([...destino.querySelectorAll<HTMLDetailsElement>(':scope > details')].map(item => [item.dataset.grupo, item]));
  destino.querySelector(':scope > .mission-vazio')?.remove();
  for (const [posicao, grupo] of grupos.entries()) {
    let item = existentes.get(grupo.chave);
    if (!item) {
      item = el('details', undefined, 'evento-grupo'); item.dataset.grupo = grupo.chave;
      const simbolo = grupo.categoria.includes('Voz') ? 'microfone' : grupo.categoria === 'Automação' ? 'automacao' : grupo.categoria === 'Incidente' ? 'sinal' : grupo.categoria === 'Operação' ? 'processador' : 'atividade';
      const resumo = el('summary'); resumo.append(distintivo(simbolo, 'evento-icone'), el('span', undefined, 'mission-evento-marca'), tempo(grupo.ultimo), el('strong'), el('span', undefined, 'mission-contagem'), el('small', undefined, 'nota'));
      const detalhes = el('div', undefined, 'mission-evento-detalhes'); detalhes.append(el('p', undefined, 'mission-intervalo nota'), el('ol', undefined, 'evento-registros'));
      item.append(resumo, detalhes); destino.append(item);
    }
    existentes.delete(grupo.chave); item.dataset.tom = grupo.tom;
    const resumo = item.querySelector('summary')!;
    resumo.querySelector('.mission-evento-marca')!.textContent = grupo.categoria;
    resumo.querySelector('time')!.replaceWith(tempo(grupo.ultimo)); resumo.querySelector('strong')!.textContent = grupo.titulo;
    resumo.querySelector('.mission-contagem')!.textContent = grupo.quantidade > 1 ? `×${grupo.quantidade}` : '›'; resumo.querySelector('small')!.textContent = grupo.detalhe || grupo.origem;
    const assinatura = JSON.stringify(grupo.registros.map(registro => [registro.instante ?? registro.quando, camposPublicos(registro)]));
    if (assinaturasGrupos.get(item) !== assinatura) {
      assinaturasGrupos.set(item, assinatura);
      item.querySelector('.mission-intervalo')!.textContent = `${grupo.quantidade} registro${grupo.quantidade > 1 ? 's' : ''} · ${horario(grupo.primeiro)}${grupo.quantidade > 1 ? ` — ${horario(grupo.ultimo)}` : ''} · ${grupo.origem}`;
      item.querySelector('.evento-registros')!.replaceChildren(...grupo.registros.map(registroOriginal));
    }
    if (destino.children[posicao] !== item) destino.insertBefore(item, destino.children[posicao] ?? null);
  }
  for (const item of existentes.values()) item.remove();
  if (!grupos.length) {
    const estadoVazio = el('div', undefined, 'mission-vazio'); estadoVazio.append(distintivo('atividade', 'mission-vazio-icone'), el('strong', destino.classList.contains('mission-timeline-lista') ? 'Sem registros recentes' : 'Aguardando eventos'), el('p', vazio, 'nota'));
    destino.append(estadoVazio);
  }
}
function criarComputador(alvo: string, nome: string, sistema: string): HTMLElement {
  const cartao = el('section', undefined, 'mission-computador'); cartao.dataset.host = alvo;
  const cabecalho = el('header', undefined, 'mission-host-titulo'), identidade = el('div'); identidade.append(el('span', sistema, 'telemetria-eyebrow'), el('h3', nome)); cabecalho.append(identidade, status('Sem dados'));
  const medidas = el('div', undefined, 'mission-medidas');
  for (const [chave, nome] of [['cpu_pct', 'CPU'], ['ram_pct', 'RAM'], ...(alvo === 'pc_principal' ? [['gpu_pct', 'GPU']] : []), ['temperatura', 'TEMP']]) {
    const instrumento = el('div', undefined, 'instrumento'); instrumento.dataset.metrica = chave;
    const titulo = el('div', undefined, 'instrumento-cabecalho'); titulo.append(el('span', nome), el('strong', '—'));
    const trilho = el('span', undefined, 'instrumento-trilho'); trilho.setAttribute('aria-hidden', 'true'); trilho.append(el('span', undefined, 'instrumento-preenchimento')); instrumento.append(titulo, trilho); medidas.append(instrumento);
  }
  const rodape = el('div', undefined, 'mission-host-rodape'); rodape.append(el('span', undefined, 'mission-host-rede'), el('time', undefined, 'nota'));
  cartao.append(cabecalho, medidas, rodape, el('p', undefined, 'mission-host-nota nota')); return cartao;
}
function atualizarComputador(cartao: HTMLElement, host: Operacao['servidores']['homelab'], alvo: string): void {
  cartao.dataset.atualidade = host.estado;
  const indicador = cartao.querySelector('.status')!; indicador.textContent = host.rotulo; indicador.className = `status status-${host.tom}`;
  for (const instrumento of cartao.querySelectorAll<HTMLElement>('[data-metrica]')) {
    const chave = instrumento.dataset.metrica!;
    const valor = chave === 'temperatura' ? numero(host.medidas.temp_cpu_c) ?? numero(host.medidas.temp_gpu_c) : numero(host.medidas[chave]);
    instrumento.dataset.estado = valor === null ? 'sem-dados' : 'com-dados';
    instrumento.querySelector('strong')!.textContent = valor === null ? '—' : formatarNumero(valor, chave === 'temperatura' ? ' °C' : '%');
    instrumento.querySelector<HTMLElement>('.instrumento-preenchimento')!.style.transform = `scaleX(${valor === null ? 0 : Math.min(1, Math.max(0, valor / 100))})`;
    instrumento.style.setProperty('--valor', String(valor === null ? 0 : Math.min(100, Math.max(0, valor))));
    instrumento.style.setProperty('--progresso', `${valor === null ? 0 : Math.min(100, Math.max(0, valor))}%`);
    instrumento.dataset.valor = valor === null ? '' : String(valor);
  }
  const rede = alvo === 'homelab' ? lista(host.medidas.rede)[0] : host.medidas;
  const rx = numero(alvo === 'homelab' ? rede?.rx_bps : rede?.rede_recepcao_kbs), tx = numero(alvo === 'homelab' ? rede?.tx_bps : rede?.rede_envio_kbs), divisor = alvo === 'homelab' ? 1024 : 1, unidade = alvo === 'homelab' ? ' KiB/s' : ' KB/s';
  cartao.querySelector('.mission-host-rede')!.textContent = rx === null && tx === null ? 'REDE · sem leitura atual' : `↓ ${rx === null ? '—' : formatarNumero(rx / divisor, unidade)}  ↑ ${tx === null ? '—' : formatarNumero(tx / divisor, unidade)}`;
  const hora = cartao.querySelector('time')!; hora.textContent = host.instante === null ? 'Sem coleta' : horario(host.instante); if (host.instante !== null) hora.dateTime = new Date(host.instante).toISOString(); else hora.removeAttribute('datetime');
  cartao.querySelector('.mission-host-nota')!.textContent = host.estado === 'online' ? 'Valores observados · — indica sensor sem leitura atual' : host.coleta.detalhe;
}

/** Palco persistente: transportes, coleta e eventos não são estados da voz web. */
export class TelaVisaoGeral {
  readonly elemento = el('div', undefined, 'tela-visao mission-operacional');
  readonly nucleo = el('div', undefined, 'core-orbita mission-core-orbita');
  private readonly estado = el('strong', undefined, 'core-estado');
  private readonly detalhe = el('p', undefined, 'mission-core-detalhe nota');
  private readonly renderizacao = el('div', undefined, 'mission-renderizacao');
  private readonly descricaoRenderizacao = el('span');
  private readonly tentar3d = botao('Tentar 3D', () => { this.nucleo.dispatchEvent(new Event('luna-core-repetir')); }, 'sutil');
  private readonly sincronizacao = el('div', undefined, 'command-sincronizacao');
  private readonly transporte = linhaSinal('Home Assistant', 'casa', 'casa');
  private readonly coleta = linhaSinal('Telemetria', 'processador', 'infraestrutura');
  private readonly vozWeb = linhaSinal('Voz · navegador', 'microfone', 'voz');
  private readonly ponte = linhaSinal('Ponte · Ubuntu', 'sinal', 'ponte');
  private readonly inteligencia = linhaSinal('Inteligência', 'cerebro', 'ia');
  private readonly midia = linhaSinal('Central de mídia', 'midia', 'midia');
  private readonly coletaHora = el('strong', undefined, 'sinal-horario');
  private readonly coletaDetalhe = el('p', undefined, 'nota');
  private readonly coletaIdade = el('span', undefined, 'mission-sinal-idade');
  private readonly fontes = mapaFontes();
  private readonly fontesLegenda = el('p', undefined, 'mission-topologia-legenda');
  private readonly feed = el('div', undefined, 'mission-feed-lista');
  private readonly cronologia = el('div', undefined, 'mission-timeline-lista');
  private readonly servicos = el('div', undefined, 'mission-servicos-lista');
  private readonly maisServicos = el('details', undefined, 'mission-mais-servicos');
  private readonly contagemServicos = el('span', undefined, 'mission-servicos-contagem nota');
  private readonly motores = el('div', undefined, 'mission-ia-lista');
  private readonly homelab = criarComputador('homelab', 'Servidor HomeLab', 'UBUNTU / INFRAESTRUTURA');
  private readonly windows = criarComputador('pc_principal', 'PC Principal', 'WINDOWS / WORKSTATION');
  private assinaturaServicos = '';
  private assinaturaMotores = '';
  private movimento?: { atualizar(chave?: string, confiavel?: boolean): void; destruir(): void };
  private carregandoMovimento = false;
  private destruida = false;
  private chaveEvento?: string;
  private readonly observarCore = new MutationObserver(() => {
    this.atualizarRenderizacao();
    if (this.nucleo.dataset.coreRenderer !== 'webgl') { this.movimento?.destruir(); this.movimento = undefined; return; }
    if (this.movimento || this.carregandoMovimento || this.destruida) return;
    this.carregandoMovimento = true;
    void carregarMovimentoOperacional(this.elemento).then(controle => {
      if (this.destruida || this.nucleo.dataset.coreRenderer !== 'webgl') controle?.destruir();
      else { this.movimento = controle; controle?.atualizar(this.chaveEvento); }
    }).catch(() => { /* A leitura permanece funcional sem motion. */ }).finally(() => { this.carregandoMovimento = false; });
  });

  constructor(ctx: ContextoTela) {
    this.elemento.dataset.commandScene = 'mission-control';
    const cabecalho = el('header', undefined, 'command-cabecalho'), titulo = el('div', undefined, 'command-cabecalho-titulo');
    const nome = el('h2', 'Centro operacional'); nome.setAttribute('aria-label', 'Centro de comando do seu HomeLab.'); titulo.append(el('span', 'LUNA / MISSION CONTROL', 'command-kicker'), nome); cabecalho.append(titulo, this.sincronizacao);
    const palco = el('section', undefined, 'command-stage'); palco.setAttribute('aria-label', 'Estado operacional do HomeLab');
    const rail = el('aside', undefined, 'command-rail command-rail-left'), subsistemas = el('section', undefined, 'mission-painel mission-subsistemas');
    subsistemas.append(tituloPainel('Visão do núcleo'), this.transporte, this.coleta, this.vozWeb, this.ponte, this.inteligencia, this.midia);
    const sinal = el('section', undefined, 'mission-painel painel-sinal'); sinal.append(tituloPainel('Conexões & coleta'), this.fontes, this.fontesLegenda, this.coletaHora, this.coletaIdade, this.coletaDetalhe); rail.append(subsistemas);
    const core = el('section', undefined, 'painel-core-central'); core.dataset.coreOperacional = 'true'; core.append(tituloPainel('LUNA CORE', 'JARVIS-HOMELAB'));
    const fundo = el('div', undefined, 'mission-core-reticula'); fundo.setAttribute('aria-hidden', 'true'); this.nucleo.dataset.lunaCore = 'true'; this.nucleo.dataset.coreRenderer = 'fallback';
    const marca = el('img', undefined, 'core-marca'); marca.src = '/luna-painel/marca/logo/luna-wordmark-master.png'; marca.alt = 'Logotipo oficial da Luna';
    this.nucleo.append(malhaReserva(), marca);
    const leitura = el('div', undefined, 'core-leitura'); leitura.setAttribute('role', 'status'); leitura.append(el('span', 'PRESENÇA OPERACIONAL', 'telemetria-eyebrow'), this.estado, this.detalhe);
    this.renderizacao.hidden = true; this.renderizacao.setAttribute('role', 'status'); this.renderizacao.append(this.descricaoRenderizacao, this.tentar3d);
    core.append(fundo, this.nucleo, leitura, this.renderizacao, el('span', 'JARVIS-HOMELAB / CENTRAL DE COMANDO', 'mission-core-contexto'));
    const atividade = el('aside', undefined, 'mission-painel painel-feed'); atividade.dataset.bloco = 'atividade'; atividade.append(tituloPainel('Atividade ao vivo', 'EVENTOS'), this.feed, botao('Ver toda a atividade', () => ctx.navegar('atividade'), 'sutil'));
    const railEventos = el('div', undefined, 'mission-rail-eventos'); railEventos.append(atividade); palco.append(rail, core, railEventos);
    const computadores = el('section', undefined, 'mission-computadores'); computadores.setAttribute('aria-label', 'Computadores monitorados'); computadores.append(tituloPainel('Computadores', 'TELEMETRIA'), this.homelab, this.windows);
    const segundaLinha = el('div', undefined, 'mission-segunda-linha'), terceiraLinha = el('div', undefined, 'mission-terceira-linha'), timeline = el('section', undefined, 'mission-painel mission-timeline'); timeline.dataset.bloco = 'timeline'; timeline.append(tituloPainel('Linha do tempo'), this.cronologia, botao('Abrir atividade completa', () => ctx.navegar('atividade'), 'sutil'));
    const servicos = el('section', undefined, 'mission-painel mission-servicos'); servicos.dataset.bloco = 'servicos'; this.maisServicos.append(el('summary', 'Outros serviços'), el('div')); servicos.append(tituloPainel('Serviços & integrações'), this.contagemServicos, this.servicos, this.maisServicos, botao('Abrir Serviços & Docker', () => ctx.navegar('servicos'), 'sutil'));
    const acoes = el('section', undefined, 'mission-painel mission-acoes'); acoes.append(tituloPainel('Comandos rápidos'));
    for (const [rotulo, destino, simbolo] of [['Falar com a Luna', 'assistente', 'microfone'], ['Central de mídia', 'midia', 'midia'], ['Casa inteligente', 'casa', 'casa'], ['Computadores', 'infraestrutura', 'infraestrutura']] as const) {
      const acao = botao(rotulo, () => ctx.navegar(destino), destino === 'assistente' ? 'primario' : 'sutil'); acao.prepend(distintivo(simbolo, 'comando-icone')); acoes.append(acao);
    }
    const ia = el('section', undefined, 'mission-painel mission-ia'); ia.append(tituloPainel('Serviços de IA', 'CONFIGURAÇÃO OBSERVADA'), this.motores, botao('Ver integrações', () => ctx.navegar('servicos'), 'sutil'));
    segundaLinha.append(servicos, timeline, acoes); terceiraLinha.append(computadores, sinal, ia); this.elemento.append(cabecalho, palco, segundaLinha, terceiraLinha); this.atualizar(ctx);
    this.observarCore.observe(this.nucleo, { attributes: true, attributeFilter: ['data-core-renderer', 'data-core-fallback'] });
  }

  private atualizarRenderizacao(): void {
    const tipo = this.nucleo.dataset.coreRenderer, motivo = this.nucleo.dataset.coreFallback;
    const mensagens: Record<string, string> = {
      'movimento-reduzido': 'Animação pausada pela preferência de movimento reduzido.',
      'tela-compacta': 'Visualização leve para tela compacta.',
      'webgl-indisponivel': 'O navegador não disponibilizou WebGL 2 para o globo.',
      'importacao-falhou': 'Não foi possível carregar a animação 3D. Recarregue a página para tentar novamente.',
      'renderizacao-falhou': 'Não foi possível iniciar o renderizador 3D.',
      'contexto-perdido': 'O navegador interrompeu o contexto gráfico.',
      'ambiente-incompativel': 'Este ambiente não disponibiliza o renderizador.',
    };
    this.renderizacao.hidden = tipo === 'webgl' || (!motivo && tipo !== 'loading');
    this.descricaoRenderizacao.textContent = tipo === 'loading' ? 'Carregando núcleo 3D…' : mensagens[motivo ?? ''] ?? 'Visualização estática.';
    this.tentar3d.hidden = tipo === 'loading' || !motivo || ['movimento-reduzido', 'tela-compacta', 'ambiente-incompativel', 'importacao-falhou'].includes(motivo);
  }

  atualizar(ctx: ContextoTela): void {
    const operacao = derivarOperacao(ctx); this.elemento.dataset.operacao = operacao.estado;
    const evento = agruparEventosOperacionais(ctx.dados?.eventos ?? []).find(item => item.recente);
    this.chaveEvento = evento ? `${evento.chave}:${evento.ultimo}:${evento.quantidade}` : undefined;
    this.movimento?.atualizar(this.chaveEvento, operacao.coleta.confiavel && ctx.conectada === true);
    if (this.estado.textContent !== operacao.rotulo) this.estado.textContent = operacao.rotulo;
    const detalhe = operacao.estado === 'atual' ? 'Dados recentes do HomeLab e Home Assistant.' : operacao.detalhe;
    if (this.detalhe.textContent !== detalhe) this.detalhe.textContent = detalhe;
    this.detalhe.title = operacao.detalhe;
    this.sincronizacao.replaceChildren(status(operacao.rotulo, operacao.tom), el('span', 'DADOS OBSERVADOS', 'telemetria-eyebrow'));
    atualizarSinal(this.transporte, ctx.conectada ? 'Conectado' : 'Desconectado', 'Transporte autenticado desta aba', ctx.conectada ? 'ok' : 'alerta');
    atualizarSinal(this.coleta, operacao.coleta.rotulo, operacao.coleta.confiavel ? 'Snapshot administrativo recente' : operacao.coleta.detalhe, operacao.coleta.tom);
    const estadosVoz = { inativa: 'Desligada', disponivel: 'Disponível', conectando: 'Conectando', ouvindo: 'Ouvindo', processando: 'Processando', respondendo: 'Respondendo', ferramenta: 'Ferramenta ativa', erro: 'Falha na sessão', desconectada: 'Desconectada' };
    atualizarSinal(this.vozWeb, estadosVoz[ctx.vozEstado], `Sessão deste navegador. ${ctx.vozDetalhe}`, ctx.vozEstado === 'erro' || ctx.vozEstado === 'desconectada' ? 'alerta' : ['ouvindo', 'respondendo'].includes(ctx.vozEstado) ? 'ok' : 'neutro');
    const luna = objeto(ctx.central?.luna), prontas = numero(luna.sessoes_prontas);
    const motores = lista(ctx.central?.servicos).filter(item => item.id === 'assistente');
    const configurados = motores.filter(item => item.disponivel === true).length;
    const detalheSessoes = !operacao.centralAtual ? 'Sem observação atual das sessões no servidor.' : luna.conectada === true && prontas !== null ? `${prontas} sessão(ões) pronta(s) no agregado do servidor; não indica captura nesta aba.` : 'Nenhuma sessão pronta no agregado do servidor.';
    atualizarSinal(this.inteligencia, !operacao.centralAtual ? 'Sem leitura atual' : !motores.length ? 'Sem observação' : configurados ? 'Assistente configurado' : 'Configuração não confirmada', `Assistente é a IA da Luna. Configuração observada não comprova disponibilidade da API. ${detalheSessoes}`, operacao.centralAtual && motores.length && !configurados ? 'alerta' : 'neutro');
    const midia = objeto(ctx.central?.midia), estadoMidia = texto(midia.estado, '');
    const rotuloMidia = !operacao.centralAtual ? 'Sem leitura atual' : midia.disponivel === false ? 'Indisponível' : estadoMidia === 'playing' ? 'Reproduzindo' : estadoMidia === 'paused' ? 'Pausada' : estadoMidia === 'idle' || estadoMidia === 'off' ? 'Em espera' : 'Não verificada';
    atualizarSinal(this.midia, rotuloMidia, [texto(midia.aplicativo, ''), texto(midia.titulo, ''), 'Estado recebido do Home Assistant; não confirma abertura autônoma do player.'].filter(Boolean).join(' · '), !operacao.centralAtual ? 'neutro' : midia.disponivel === false ? 'alerta' : estadoMidia === 'playing' ? 'ok' : 'neutro');
    const ponte = lista(ctx.dados?.host.servicos).find(item => item.nome === 'aurora-ponte-voz.service'), estadoPonte = classificarServico(ponte ?? {}, operacao.coleta.confiavel, 'servico'); atualizarSinal(this.ponte, ponte ? estadoPonte.rotulo : 'Sem observação', 'Estado do serviço · não comprova escuta ou fala', ponte ? estadoPonte.tom : 'neutro');
    this.coletaHora.textContent = horario(operacao.coleta.instante); this.coletaDetalhe.textContent = operacao.coleta.detalhe;
    const idade = operacao.coleta.idadeMs; this.coletaIdade.textContent = idade === null || idade < 0 ? operacao.coleta.rotulo : `Há ${idade < 60000 ? `${Math.floor(idade / 1000)} s` : `${Math.floor(idade / 60000)} min`} · ${operacao.coleta.rotulo.toLowerCase()}`;
    atualizarComputador(this.homelab, operacao.servidores.homelab, 'homelab'); atualizarComputador(this.windows, operacao.servidores.pc_principal, 'pc_principal');
    const tons = { web: ctx.conectada ? 'ok' : 'alerta', ha: ctx.conectada ? 'ok' : 'alerta', homelab: operacao.servidores.homelab.tom, windows: operacao.servidores.pc_principal.tom };
    for (const no of this.fontes.querySelectorAll<SVGElement>('[data-fonte]')) no.dataset.tom = tons[no.dataset.fonte as keyof typeof tons];
    const hostsAtuais = Object.values(operacao.servidores).filter(host => host.estado === 'online').length;
    this.fontesLegenda.textContent = `${hostsAtuais}/2 computadores com leitura atual`;
    this.fontesLegenda.title = 'Relações entre fontes observadas; não representa teste de conectividade direta entre equipamentos.';
    const automacoes = lista(objeto(ctx.central?.casa).automacoes).filter(item => instante(item.ultima_execucao) !== null).map(item => ({ ...item, tipo: 'automacao', titulo: item.nome, instante: item.ultima_execucao, origem: 'Home Assistant' }));
    const grupos = agruparEventosOperacionais([...lista(ctx.dados?.eventos), ...automacoes]).slice(0, 4);
    this.feed.parentElement!.dataset.vazio = String(grupos.length === 0);
    this.feed.parentElement!.dataset.quantidade = String(grupos.length);
    atualizarGrupos(this.feed, grupos, 'Nenhum evento publicado nesta coleta.');
    atualizarGrupos(this.cronologia, agruparEventosOperacionais([...lista(ctx.dados?.operacional.auditoria), ...lista(ctx.dados?.operacional.incidentes), ...lista(ctx.dados?.eventos)]).slice(0, 5), 'Os próximos registros recebidos aparecerão aqui.');
    const itens: (Registro & { classe: string })[] = [...lista(ctx.dados?.host.servicos).map(item => ({ ...item, classe: 'servico' })), ...lista(ctx.dados?.host.containers).map(item => ({ ...item, classe: 'container' }))];
    itens.sort((a, b) => classificarPapelServico(a).ordem - classificarPapelServico(b).ordem || identidadeServico(texto(a.nome)).ordem - identidadeServico(texto(b.nome)).ordem);
    const assinatura = JSON.stringify([itens, operacao.coleta.confiavel]);
    if (assinatura !== this.assinaturaServicos) {
      this.assinaturaServicos = assinatura;
      const linhas = itens.map(item => { const estado = classificarServico(item, operacao.coleta.confiavel, item.classe === 'servico' ? 'servico' : 'container'), identidade = identidadeServico(texto(item.nome)), papel = classificarPapelServico(item); const linha = el('article', undefined, 'servico-item'); linha.dataset.servico = texto(item.nome); linha.dataset.tom = estado.tom; linha.dataset.papel = identidade.papel; linha.title = `${texto(item.nome)} · ${papel.rotulo} · ${estado.detalhe}`; linha.append(distintivo(identidade.simbolo, 'servico-icone'), el('strong', identidade.nome), status(estado.rotulo, estado.tom), el('small', `${papel.rotulo} · ${estado.detalhe}`, 'nota')); return linha; });
      this.servicos.replaceChildren(...linhas.slice(0, 6)); if (!itens.length) this.servicos.append(el('p', 'Sem inventário de serviços recebido.', 'nota'));
      this.maisServicos.hidden = itens.length <= 6; this.maisServicos.querySelector('summary')!.textContent = `Outros serviços · ${Math.max(0, itens.length - 6)}`; this.maisServicos.querySelector('div')!.replaceChildren(...linhas.slice(6)); this.contagemServicos.textContent = `${itens.length} observados · ${operacao.falhasConfirmadas} falha${operacao.falhasConfirmadas === 1 ? '' : 's'} confirmada${operacao.falhasConfirmadas === 1 ? '' : 's'}${operacao.coleta.confiavel ? '' : ' · leitura sem atualização'}`;
    }
    const assinaturaMotores = JSON.stringify([motores, operacao.centralAtual]);
    if (assinaturaMotores !== this.assinaturaMotores) {
      this.assinaturaMotores = assinaturaMotores;
      this.motores.replaceChildren(...motores.map(item => {
        const linha = el('article', undefined, 'mission-ia-item'), configurado = item.disponivel === true;
        const detalhe = texto(item.detalhe) || 'Configuração observada; não confirma sessão ativa ou disponibilidade da API.';
        linha.dataset.tom = operacao.centralAtual && item.disponivel === false ? 'alerta' : 'neutro'; linha.title = detalhe;
        linha.dataset.papel = /whisper|piper|kokoro|supertonic/i.test(`${texto(item.id)} ${texto(item.nome)}`) ? 'voz' : 'ia';
        linha.append(distintivo(linha.dataset.papel === 'voz' ? 'microfone' : 'cerebro', 'mission-ia-icone'), el('strong', texto(item.nome) || texto(item.id)), status(!operacao.centralAtual ? 'Sem leitura atual' : configurado ? 'Configurado' : item.disponivel === false ? 'Configuração não confirmada' : 'Não verificado', operacao.centralAtual && item.disponivel === false ? 'alerta' : 'neutro'), el('small', detalhe, 'nota'));
        return linha;
      }));
      if (!motores.length) this.motores.append(el('p', 'Voz em Tempo Real sem observação recebida.', 'nota mission-vazio'));
    }
  }
  destruir(): void { this.destruida = true; this.observarCore.disconnect(); this.movimento?.destruir(); this.movimento = undefined; this.elemento.remove(); }
}
export function desenharVisaoGeral(ctx: ContextoTela): HTMLElement { return new TelaVisaoGeral(ctx).elemento; }
