import { ClienteLuna } from './cliente.js';
import { ControladorVoz } from './voz.js';
import type { ContextoTela, EstadoLuna, EventoLuna, HassLuna, Registro, Rota } from './tipos.js';
import { atual, botao, campo, el, horario, icone, objeto, texto, vazio } from './dom.js';
import { TelaAssistente } from './telas/assistente.js';
import { TelaVisaoGeral } from './telas/visao-geral.js';
import { agruparEventosOperacionais, derivarOperacao } from './operacao-central.js';
import { desenharInfraestrutura } from './telas/infraestrutura.js';
import { desenharServicos } from './telas/servicos.js';
import { desenharCasa } from './telas/casa.js';
import { TelaMidia } from './telas/midia.js';
import { desenharAtividade } from './telas/atividade.js';
import { estadoNucleo, montarNucleoLuna, type ControleNucleoLuna, type EstadoNucleoLuna } from './core-luna.js';

const ROTAS: readonly [Rota, string, string][] = [
  ['visao-geral', 'Central de Comando', 'Jarvis-Homelab'], ['assistente', 'Luna AI', 'Uma conversa com o seu ambiente'],
  ['infraestrutura', 'Infraestrutura', 'Os computadores que movem tudo'], ['servicos', 'Serviços & Docker', 'A base da sua operação'],
  ['casa', 'Smart Home', 'Seu espaço, do seu jeito'], ['midia', 'Media Center', 'O próximo play começa aqui'], ['atividade', 'Automação & atividade', 'O que aconteceu e o que vem a seguir'],
];
const ESTADOS: Record<EstadoLuna, string> = { inativa: 'Inativa', disponivel: 'Disponível', conectando: 'Conectando', ouvindo: 'Ouvindo', processando: 'Processando', respondendo: 'Respondendo', ferramenta: 'Executando ferramenta', erro: 'Atenção', desconectada: 'Desconectada' };

export async function carregarFontes(): Promise<void> {
  if (!globalThis.FontFace || !document.fonts) return;
  await Promise.allSettled([['Manrope', 'manrope.ttf', '200 800'], ['JetBrains Mono', 'jetbrains-mono.ttf', '100 800']].map(async ([familia, arquivo, peso]) => {
    if (!familia || !arquivo || !peso || [...document.fonts].some(fonte => fonte.family === familia)) return;
    const fonte = new FontFace(familia, `url(${new URL(`../${arquivo}`, import.meta.url).href})`, { weight: peso, display: 'swap' });
    document.fonts.add(await fonte.load());
  }));
}

export class PainelAurora extends HTMLElement {
  private readonly sombra = this.attachShadow({ mode: 'open' });
  private readonly estrutura = el('div', undefined, 'aplicacao');
  private readonly lateral = el('aside', undefined, 'lateral');
  private readonly conteudo = el('main', undefined, 'conteudo');
  private readonly corpo = el('div', undefined, 'corpo-tela');
  private readonly titulo = el('h1');
  private readonly relogio = el('time', undefined, 'topo-relogio');
  private readonly saudeTopo = el('span', 'Aguardando dados', 'topo-saude');
  private readonly estadoLateral = el('span', 'Microfone desligado', 'lateral-voz-estado');
  private pulsoRelogio?: ReturnType<typeof setInterval>;
  private readonly descricao = el('p', undefined, 'nota');
  private readonly aviso = el('div', undefined, 'aviso');
  private readonly avisoConexao = el('div', undefined, 'aviso aviso-conexao');
  private readonly presenca = el('div', undefined, 'presenca');
  private readonly nucleo = el('div', undefined, 'nucleo');
  private readonly estadoTexto = el('strong');
  private readonly detalheVoz = el('span', undefined, 'nota');
  private readonly botaoVoz = botao('Falar com a Luna', async () => { if (this.voz?.emAndamento) this.voz.parar(); else await this.voz?.iniciar(); }, 'primario');
  private readonly microfoneLateral = botao('Falar com a Luna', () => { if (!this.botaoVoz.disabled) this.botaoVoz.click(); }, 'sutil');
  private quadroAudio?: number;
  private readonly ouvir = botao('Ouvir resposta', async () => { await this.voz?.ouvirResposta(); });
  private readonly menu = botao('Abrir navegação', () => { this.abrirMenu(); }, 'sutil');
  private readonly transcricao = el('div', undefined, 'transcricao');
  private readonly compositor = el('form', undefined, 'compositor');
  private readonly mensagem = el('textarea');
  private readonly enviar = el('button', 'Enviar', 'botao botao-primario');
  private readonly cliente = new ClienteLuna(() => { this.receberDados(); });
  private voz?: ControladorVoz;
  private rota: Rota = 'visao-geral';
  private hostSelecionado: 'homelab' | 'pc_principal' = 'homelab';
  private periodo = 24;
  private eventos: EventoLuna[] = [];
  private midia?: TelaMidia;
  private hassAtual?: HassLuna;
  private usuario = '';
  private montada = false;
  private som = true;
  private atualizacaoPendente = false;
  private quadroAtualizacao?: number;
  private modal?: HTMLDialogElement;
  private readonly contexto: ContextoTela;
  private coreHost?: HTMLElement;
  private core?: ControleNucleoLuna;
  private assistente?: TelaAssistente;
  private mission?: TelaVisaoGeral;
  private readonly tecla = (evento: Event): void => {
    if (!(evento instanceof KeyboardEvent)) return;
    if (evento.key === 'Escape') this.fecharMenu();
    if (evento.key === 'Tab' && this.estrutura.classList.contains('menu-aberto')) {
      const controles = [...this.lateral.querySelectorAll<HTMLButtonElement>('button')];
      const primeiro = controles[0], ultimo = controles.at(-1);
      if (evento.shiftKey && this.sombra.activeElement === primeiro) { evento.preventDefault(); ultimo?.focus(); }
      else if (!evento.shiftKey && this.sombra.activeElement === ultimo) { evento.preventDefault(); primeiro?.focus(); }
    }
  };

  constructor() {
    super();
    const dadosAtuais = () => this.cliente.dados;
    const centralAtual = () => this.cliente.central ? { ...this.cliente.central,
      servicos: atual(this.cliente.estados?.verificado_em, Date.now(), 60000) ? this.cliente.estados?.servicos : [] } : null;
    const historicoAtual = () => this.cliente.historico;
    const hostAtual = () => this.hostSelecionado;
    const periodoAtual = () => this.periodo;
    const vozEstadoAtual = (): EstadoLuna => this.voz?.estado ?? 'inativa';
    const vozDetalheAtual = (): string => this.detalheVoz.textContent ?? '';
    const clienteAtual = this.cliente;
    this.contexto = {
      get conectada() { return clienteAtual.conectada; }, get centralRecebidaEm() { return clienteAtual.instanteCentral; },
      get dados() { return dadosAtuais(); }, get central() { return centralAtual(); }, get historico() { return historicoAtual(); },
      get vozEstado() { return vozEstadoAtual(); }, get vozDetalhe() { return vozDetalheAtual(); },
      get hostSelecionado() { return hostAtual(); }, get periodo() { return periodoAtual(); },
      selecionarHost: alvo => { this.hostSelecionado = alvo; this.desenharTela(); },
      selecionarPeriodo: async horas => { this.periodo = horas; await this.cliente.carregarHistorico(horas); },
      acao: async (nome, dados = {}) => await this.executar(nome, dados),
      navegar: rota => { this.navegar(rota); }, avisar: (mensagem, erro = false) => { this.avisar(mensagem, erro); },
    };
    const estilos = el('link'); estilos.rel = 'stylesheet'; estilos.href = new URL('./central.css', import.meta.url).href;
    const pular = el('a', 'Pular para o conteúdo', 'pular'); pular.href = '#conteudo';
    pular.addEventListener('click', evento => { evento.preventDefault(); this.conteudo.focus(); });
    this.conteudo.id = 'conteudo'; this.conteudo.tabIndex = -1;
    this.lateral.id = 'navegacao';
    const marca = el('div', undefined, 'marca');
    const logotipo = el('img'); logotipo.src = '/luna-painel/marca/logo/luna-wordmark-master.png'; logotipo.alt = 'Luna'; logotipo.className = 'marca-logo';
    marca.append(logotipo, el('span', 'Command Center', 'marca-subtitulo'), el('span', '4.0', 'marca-versao'));
    const fechar = botao('Fechar navegação', () => { this.fecharMenu(); }, 'sutil'); fechar.classList.add('fechar-menu');
    const navegacao = el('nav'); navegacao.setAttribute('aria-label', 'Navegação principal');
    for (const [rota, titulo] of ROTAS) {
      const item = botao(titulo, () => { this.navegar(rota); }, 'sutil'); item.prepend(icone(rota)); item.dataset.rota = rota; navegacao.append(item);
    }
    const rodape = el('div', undefined, 'lateral-rodape');
    this.microfoneLateral.classList.add('lateral-voz-botao'); this.microfoneLateral.setAttribute('aria-label', 'Falar com a Luna'); this.microfoneLateral.replaceChildren(icone('microfone'));
    const medidorLateral = el('div', undefined, 'lateral-voz-medidor'); medidorLateral.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 21; i++) { const barra = el('span'); barra.style.setProperty('--peso', String(.25 + (1 - Math.abs(i - 10) / 11) * .75)); medidorLateral.append(barra); }
    rodape.append(el('span', 'SESSÃO DE VOZ', 'lateral-voz-titulo'), medidorLateral, this.estadoLateral, this.microfoneLateral, el('p', 'JARVIS-HOMELAB / LUNA 4.0', 'nota'));
    this.lateral.append(marca, fechar, navegacao, rodape);
    const topo = el('header', undefined, 'topo'); const titulos = el('div'); titulos.append(this.titulo, this.descricao);
    this.menu.prepend(icone('menu')); this.menu.setAttribute('aria-expanded', 'false'); this.menu.setAttribute('aria-controls', 'navegacao');
    const atualizar = botao('Atualizar', async () => { await this.cliente.conferir(); }, 'sutil'); atualizar.prepend(icone('atualizar'));
    this.relogio.setAttribute('aria-label', 'Data e hora local'); topo.append(this.menu, this.saudeTopo, this.relogio, titulos, atualizar);
    this.aviso.setAttribute('role', 'status'); this.aviso.hidden = true; this.avisoConexao.hidden = true; this.avisoConexao.setAttribute('role', 'status');
    const centro = el('div', undefined, 'presenca-texto'); centro.append(this.estadoTexto, this.detalheVoz);
    this.nucleo.setAttribute('aria-hidden', 'true'); this.nucleo.append(el('span'), el('span'), el('span'));
    this.ouvir.hidden = true;
    const som = botao('Som ligado', () => { this.som = !this.som; this.voz?.definirSom(this.som); som.textContent = this.som ? 'Som ligado' : 'Som desligado'; som.setAttribute('aria-pressed', String(this.som)); }, 'sutil'); som.classList.add('botao-som'); som.setAttribute('aria-pressed', 'true');
    const visualizador = el('span', undefined, 'visualizador-voz'); visualizador.setAttribute('aria-hidden', 'true');
    for (let indice = 0; indice < 9; indice += 1) visualizador.append(el('span', undefined, `onda-${indice + 1}`));
    this.presenca.classList.add('barra-luna');
    this.presenca.append(this.nucleo, centro, visualizador, this.ouvir, som, this.botaoVoz);
    this.presenca.setAttribute('aria-label', 'Estado da Luna neste navegador');
    this.conteudo.append(topo, this.avisoConexao, this.aviso, this.corpo, this.presenca);
    const fundo = botao('Fechar navegação', () => { this.fecharMenu(); }); fundo.className = 'fundo-menu'; fundo.tabIndex = -1;
    this.estrutura.append(this.lateral, fundo, this.conteudo); this.sombra.append(estilos, pular, this.estrutura);
    this.transcricao.setAttribute('role', 'log'); this.transcricao.setAttribute('aria-label', 'Conversa com a Luna'); this.transcricao.setAttribute('aria-live', 'polite');
    this.mensagem.rows = 2; this.mensagem.maxLength = 1000; this.mensagem.placeholder = 'Escreva à Luna · Assistente responde em texto'; this.mensagem.setAttribute('aria-label', 'Mensagem para a Luna via Assistente, até 1.000 caracteres. Resposta somente em texto.');
    this.enviar.type = 'submit'; this.compositor.append(this.mensagem, this.enviar);
    this.compositor.addEventListener('submit', evento => {
      evento.preventDefault(); const texto = this.mensagem.value.trim();
      if (texto.length > 1000) { this.avisar('Use até 1.000 caracteres. A mensagem foi mantida no campo e não foi enviada.', true); return; }
      if (!texto || !this.voz || this.voz.emAndamento) return;
      this.mensagem.value = ''; void this.voz.enviarTexto(texto);
    });
    this.sombra.addEventListener('falha-luna', () => { this.avisar('A solicitação não foi concluída. Confira o estado antes de repetir.', true); });
    this.sombra.addEventListener('focusout', () => {
      if(this.atualizacaoPendente&&this.quadroAtualizacao===undefined){
        // Aguarda a transferência nativa de foco antes de reconstruir controles.
        this.quadroAtualizacao=requestAnimationFrame(()=>{this.quadroAtualizacao=undefined;if(this.montada)this.receberDados();});
      }
    });
  }
  set hass(hass: HassLuna | undefined) {
    const usuario = hass?.user?.id ?? '';
    if (usuario !== this.usuario || (this.hassAtual?.connection && this.hassAtual.connection !== hass?.connection)) {
      this.destruirCore(); this.assistente?.destruir(); this.assistente = undefined;
      this.eventos = []; this.midia = undefined; this.modal?.close(); this.modal?.remove(); this.modal = undefined;
      this.mensagem.value = ''; this.corpo.replaceChildren();
    }
    this.usuario = usuario; this.hassAtual = hass;
    this.cliente.definirHass(hass); this.voz?.atualizar(hass);
  }
  connectedCallback(): void {
    if (this.montada) return; this.montada = true;
    const marcarHora = (): void => { const agora = new Date(); this.relogio.dateTime = agora.toISOString(); this.relogio.replaceChildren(el('span', agora.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })), el('strong', agora.toLocaleTimeString('pt-BR'))); };
    marcarHora(); this.pulsoRelogio = setInterval(marcarHora, 1000);
    this.voz = new ControladorVoz({ aoEstado: (estado, detalhe) => { this.atualizarVoz(estado, detalhe); },
      aoMensagens: mensagens => {
        const pertoDoFim = this.transcricao.scrollHeight - this.transcricao.scrollTop - this.transcricao.clientHeight < 100;
        const existentes = new Map([...this.transcricao.querySelectorAll<HTMLElement>('[data-mensagem-id]')].map(no => [no.dataset.mensagemId, no]));
        const ids = new Set(mensagens.map(mensagem => mensagem.id));
        if (!mensagens.length) this.transcricao.replaceChildren(vazio('O que vamos fazer hoje?', 'Escreva uma mensagem ou toque em Falar com a Luna. O histórico fica nesta sessão.'));
        else this.transcricao.querySelector('.estado-vazio')?.remove();
        for (const mensagem of mensagens) {
          let balao = existentes.get(mensagem.id);
          if (!balao) {
            balao = el('article', undefined, `mensagem mensagem-${mensagem.autor}`); balao.dataset.mensagemId = mensagem.id;
            balao.append(el('span', mensagem.autor === 'luna' ? 'Luna' : 'Você', 'autor'), el('p', mensagem.texto), el('time', horario(mensagem.instante), 'nota')); this.transcricao.append(balao);
          } else { const conteudo = balao.querySelector('p'); if (conteudo && conteudo.textContent !== mensagem.texto) conteudo.textContent = mensagem.texto; }
        }
        for (const [id, no] of existentes) if (!id || !ids.has(id)) no.remove();
        if (pertoDoFim) this.transcricao.scrollTop = this.transcricao.scrollHeight;
        this.assistente?.atualizarRolagem();
      }, aoEvento: evento => { this.eventos = [...this.eventos.slice(-99), evento]; this.atualizarAssistente(); },
    });
    this.voz.atualizar(this.hassAtual); this.cliente.definirHass(this.hassAtual); this.cliente.iniciar(); void this.cliente.atualizar();
    this.sombra.addEventListener('keydown', this.tecla); void carregarFontes(); this.navegar(this.rota);
  }
  disconnectedCallback(): void {
    if(this.quadroAtualizacao!==undefined)cancelAnimationFrame(this.quadroAtualizacao);this.quadroAtualizacao=undefined;
    if (this.quadroAudio !== undefined) cancelAnimationFrame(this.quadroAudio); this.quadroAudio = undefined;
    clearInterval(this.pulsoRelogio); this.pulsoRelogio = undefined;
    this.mission?.destruir(); this.mission = undefined;
    this.montada = false; this.destruirCore(); this.assistente?.destruir(); this.assistente = undefined; this.voz?.destruir(); this.voz = undefined; this.cliente.destruir();
    this.midia = undefined; this.eventos = []; this.modal?.close(); this.modal?.remove(); this.modal = undefined;
    this.sombra.removeEventListener('keydown', this.tecla);
  }
  private abrirMenu(): void { this.estrutura.classList.add('menu-aberto'); this.conteudo.inert = true; this.menu.setAttribute('aria-expanded', 'true'); this.lateral.querySelector<HTMLButtonElement>('button')?.focus(); }
  private fecharMenu(): void { const aberta = this.estrutura.classList.contains('menu-aberto'); this.estrutura.classList.remove('menu-aberto'); this.conteudo.inert = false; this.menu.setAttribute('aria-expanded', 'false'); if (aberta) this.menu.focus(); }
  private navegar(rota: Rota): void {
    if (this.rota === 'assistente' && rota !== this.rota) { this.assistente?.destruir(); this.assistente = undefined; }
    if ((this.rota === 'visao-geral' || this.rota === 'assistente') && rota !== this.rota) this.destruirCore();
    if (this.rota === 'visao-geral' && rota !== this.rota) { this.mission?.destruir(); this.mission = undefined; }
    this.rota = rota; this.estrutura.dataset.rota = rota; this.fecharMenu(); const definicao = ROTAS.find(item => item[0] === rota);
    this.titulo.textContent = definicao?.[1] ?? 'Luna'; this.descricao.textContent = definicao?.[2] ?? '';
    for (const item of this.lateral.querySelectorAll<HTMLButtonElement>('[data-rota]')) {
      if (item.dataset.rota === rota) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    }
    this.desenharTela(); this.ownerDocument.defaultView?.scrollTo({ top: 0, behavior: 'auto' });
    if (rota === 'infraestrutura') void this.cliente.carregarHistorico(this.periodo);
  }
  private atualizarVoz(estado: EstadoLuna, detalhe: string): void {
    this.estadoLateral.textContent = `Sessão web · ${ESTADOS[estado]}`; this.estadoLateral.title = detalhe; this.lateral.dataset.voz = estado;
    this.presenca.dataset.estado = estado; this.estadoTexto.textContent = `Luna · ${ESTADOS[estado]}`; this.detalheVoz.textContent = detalhe;
    this.atualizarAssistente();
    const rotulo = this.voz?.emAndamento ? 'Encerrar conversa' : 'Falar com a Luna';
    this.botaoVoz.replaceChildren(icone('microfone'), document.createTextNode(rotulo)); this.microfoneLateral.setAttribute('aria-label', rotulo);
    this.botaoVoz.disabled = !this.cliente.conectada && !this.voz?.emAndamento;
    this.microfoneLateral.disabled = this.botaoVoz.disabled;
    this.enviar.disabled = this.voz?.emAndamento === true || !this.cliente.conectada;
    this.ouvir.hidden = !this.voz?.audioPendente;
    this.core?.atualizar(this.estadoNucleo());
    if (this.rota === 'visao-geral') this.mission?.atualizar(this.contexto);
    if (this.quadroAudio !== undefined) cancelAnimationFrame(this.quadroAudio); this.quadroAudio = undefined;
    const atualizarNivel = (): void => {
      const ativo = this.voz?.estado === 'ouvindo' || this.voz?.estado === 'respondendo';
      const nivel = ativo ? this.voz?.nivelAudio() : null;
      this.lateral.style.setProperty('--nivel-audio', String(nivel === null || nivel === undefined ? 0 : Math.min(1, Math.max(0, nivel))));
      this.presenca.style.setProperty('--nivel-audio', String(nivel === null || nivel === undefined ? 0 : Math.min(1, Math.max(0, nivel))));
      if (ativo && this.montada) this.quadroAudio = requestAnimationFrame(atualizarNivel);
      else this.quadroAudio = undefined;
    }; atualizarNivel();
  }
  private receberDados(): void {
    if (!this.montada) return;
    const operacao = derivarOperacao(this.contexto); this.saudeTopo.textContent = operacao.rotulo; this.saudeTopo.dataset.tom = operacao.tom; this.saudeTopo.title = operacao.detalhe;
    this.avisoConexao.textContent = !this.cliente.conectada ? 'Sem conexão administrativa com o Home Assistant. Controles indisponíveis.' :
      this.cliente.exigeConferencia ? 'Resultado ainda não conferido. Use Atualizar e confira o estado antes de repetir a ação.' :
      this.cliente.aguardandoResultado ? 'Solicitação em andamento. Aguarde o resultado antes de enviar outra ação.' : this.cliente.erro;
    this.avisoConexao.hidden = !this.avisoConexao.textContent;
    this.estrutura.classList.toggle('operando', this.cliente.bloqueada);
    this.estrutura.classList.toggle('movimento-reduzido', objeto(this.cliente.dados?.operacional.preferencias).movimento_reduzido === true);
    this.corpo.inert = !['assistente', 'visao-geral'].includes(this.rota) && this.cliente.bloqueada;
    // A busca e a revisão de mídia permanecem montadas durante as consultas.
    if (this.rota === 'midia' && this.midia) { this.midia.atualizar(); return; }
    if (this.rota === 'assistente') { if (!this.assistente) this.desenharTela(); this.atualizarAssistente(); this.core?.atualizar(this.estadoNucleo()); return; }
    if (this.rota === 'visao-geral') { this.desenharTela(); return; }
    const foco = this.sombra.activeElement;
    if ((foco && this.corpo.contains(foco) && (foco.matches('button,input,textarea,select,summary,[tabindex="0"]') || foco.closest('form,details[open]'))) || this.corpo.querySelector('form[data-preservar="true"][data-sujo="true"]')) { this.atualizacaoPendente = true; return; }
    this.atualizacaoPendente = false; this.desenharTela();
  }
  private desenharTela(): void {
    if (!this.montada) return;
    if (this.rota === 'visao-geral') {
      this.corpo.inert = false;
      this.mission ??= new TelaVisaoGeral(this.contexto);
      if (!this.corpo.contains(this.mission.elemento)) this.corpo.replaceChildren(this.mission.elemento);
      this.mission.atualizar(this.contexto); this.coreHost = this.mission.nucleo;
      this.core ??= montarNucleoLuna(this.coreHost, this.estadoNucleo()); this.core.atualizar(this.estadoNucleo());
      return;
    }
    if (this.rota === 'assistente') {
      if (!this.voz) return;
      this.corpo.inert = false;
      this.assistente ??= new TelaAssistente(this.voz, this.transcricao, this.compositor);
      this.corpo.replaceChildren(this.assistente.elemento);
      this.coreHost = this.assistente.nucleo;
      this.core ??= montarNucleoLuna(this.coreHost, this.estadoNucleo());
      this.atualizarAssistente();
      return;
    }
    if (this.rota === 'midia') { this.midia ??= new TelaMidia(this.contexto); this.midia.atualizar(); this.corpo.replaceChildren(this.midia.elemento); return; }
    const desenhar = { infraestrutura: desenharInfraestrutura, servicos: desenharServicos, casa: desenharCasa, atividade: desenharAtividade }[this.rota];
    const abertos = [...this.corpo.querySelectorAll('details')].map((elemento, indice) => elemento.open ? indice : -1);
    const rolagens=[...this.corpo.querySelectorAll<HTMLElement>('[data-preservar-rolagem]')].map(no=>({chave:no.dataset.preservarRolagem,topo:no.scrollTop,esquerda:no.scrollLeft}));
    const tela = desenhar(this.contexto);
    this.corpo.replaceChildren(tela);
    for(const no of this.corpo.querySelectorAll<HTMLElement>('[data-preservar-rolagem]')){
      const salvo=rolagens.find(item=>item.chave===no.dataset.preservarRolagem);
      if(salvo){no.scrollTop=salvo.topo;no.scrollLeft=salvo.esquerda;}
    }
    for (const [indice, elemento] of [...this.corpo.querySelectorAll('details')].entries()) if (abertos.includes(indice)) elemento.open = true;
    if (this.rota === 'atividade' && this.eventos.length) {
      const lista = el('section', undefined, 'painel'); lista.append(el('h2', 'Nesta conversa'));
      for (const evento of this.eventos.slice(-20).reverse()) { const linha = el('article', undefined, 'linha-dado'); linha.append(el('strong', evento.titulo), el('p', evento.detalhe), el('time', horario(evento.instante), 'nota')); lista.append(linha); }
      this.corpo.append(lista);
    }
  }
  private estadoNucleo(): EstadoNucleoLuna {
    if (this.rota === 'visao-geral') {
      const operacao = derivarOperacao(this.contexto);
      const evento = agruparEventosOperacionais(this.cliente.dados?.eventos ?? []).find(item => item.recente);
      const cpu = operacao.servidores.homelab.medidas.cpu_pct;
      return { apresentacao: 'operacional', mode: operacao.estado === 'desconectado' ? 'unavailable' : 'idle',
        health: operacao.estado === 'desconectado' ? 'offline' : operacao.estado === 'atual' ? 'healthy' : operacao.estado === 'atencao' ? 'degraded' : 'unknown',
        activityLevel: null, updatedAt: operacao.coleta.instante === null ? null : new Date(operacao.coleta.instante).toISOString(),
        eventoOperacional: evento ? `${evento.chave}:${evento.ultimo}:${evento.quantidade}` : undefined,
        eventoConfiavel: operacao.coleta.confiavel && this.cliente.conectada,
        cargaOperacional: typeof cpu === 'number' ? cpu / 100 : null };
    }
    const observado = this.voz?.observacao;
    return { ...estadoNucleo(this.voz?.estado ?? 'inativa', this.hassAtual?.connection?.connected === true,
      observado ? new Date(observado.atualizadoEm).toISOString() : null, this.voz?.estado === 'erro'), lerNivelAudio: this.voz?.nivelAudio };
  }
  private destruirCore(): void {
    this.core?.destruir(); this.core = undefined; this.coreHost = undefined;
  }
  private atualizarAssistente(): void {
    this.assistente?.atualizar(this.cliente, this.detalheVoz.textContent ?? '', this.eventos, this.som);
  }
  private avisar(mensagem: string, erro = false): void { this.aviso.textContent = mensagem; this.aviso.hidden = false; this.aviso.classList.toggle('aviso-erro', erro); }
  private async executar(nome: string, dados: Registro): Promise<Registro> {
    let resposta: Registro;
    if (nome === 'midia' || nome === 'luz') resposta = await this.cliente.comando('central', nome, dados);
    else if (nome === 'plataforma') resposta = await this.cliente.comando('plataforma', texto(dados.acao, ''), objeto(dados.dados));
    else if (nome === 'energia_preparar' || nome === 'administracao_preparar') {
      const energia = nome === 'energia_preparar';
      resposta = await this.cliente.comando('plataforma', energia ? 'energia' : 'operacao', { ...dados, etapa: 'preparar' });
      if (resposta.estado === 'aguardando_confirmacao') this.revisarOperacao(energia, dados, resposta);
    } else if (nome === 'energia_cancelar') resposta = await this.cliente.comando('plataforma', 'energia', { ...dados, etapa: 'cancelar' });
    else throw new Error('Operação não disponível.');
    if (resposta.resposta || resposta.mensagem) this.avisar(texto(resposta.resposta ?? resposta.mensagem), resposta.confirmado !== true && resposta.estado === 'resultado_incerto');
    return resposta;
  }
  private revisarOperacao(energia: boolean, pedido: Registro, resposta: Registro): void {
    this.modal?.remove(); const modal = el('dialog', undefined, 'dialogo'); this.modal = modal;
    const titulo = el('h2', energia ? 'Revisar controle de energia' : 'Revisar operação'); titulo.id = 'titulo-operacao'; modal.setAttribute('aria-labelledby', titulo.id);
    const frase = texto(resposta.confirmacao, ''); const identificador = texto(resposta.identificador, '');
    const entrada = campo('Digite a frase para confirmar'); entrada.entrada.autocomplete = 'off';
    const alerta = el('p', '', 'aviso-erro');
    const cancelar = botao('Voltar', async () => { modal.close(); if (energia) await this.cliente.comando('plataforma', 'energia', { etapa: 'desistir', identificador }); });
    const confirmar = botao('Confirmar operação', async () => {
      if (entrada.entrada.value !== frase) { alerta.textContent = 'A frase precisa corresponder à revisão.'; return; }
      confirmar.disabled = true; cancelar.disabled = true;
      try {
        const retorno = await this.cliente.comando('plataforma', energia ? 'energia' : 'operacao', { etapa: 'confirmar', identificador, confirmacao: entrada.entrada.value });
        modal.close(); this.avisar(texto(retorno.resposta ?? retorno.estado), retorno.confirmado !== true);
      } catch { alerta.textContent = 'Não confirmei o resultado. Feche e confira o estado antes de repetir.'; cancelar.disabled = false; }
    }, 'perigo');
    modal.append(titulo, el('p', `${texto(pedido.operacao, 'Desligamento')} · ${texto(pedido.alvo)}`), el('p', texto(resposta.resposta, 'Confira o alvo e a operação antes de confirmar.')),
      el('p', `Frase: ${frase}`), entrada.elemento, alerta, cancelar, confirmar);
    modal.addEventListener('close', () => { modal.remove(); if (this.modal === modal) this.modal = undefined; });
    this.sombra.append(modal); modal.showModal(); entrada.entrada.focus();
  }
}
if (!customElements.get('painel-aurora')) customElements.define('painel-aurora', PainelAurora);
