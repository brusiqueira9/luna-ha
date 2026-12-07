import type { ClienteLuna } from '../cliente.js';
import type { ControladorVoz } from '../voz.js';
import type { EventoLuna, EstadoLuna } from '../tipos.js';
import { atual, botao, el, horario, lista, status, texto } from '../dom.js';

const ESTADOS: Record<EstadoLuna, string> = { inativa: 'Sem sessão', disponivel: 'Disponível', conectando: 'Conectando', ouvindo: 'Ouvindo', processando: 'Processando', ferramenta: 'Executando ferramenta', respondendo: 'Respondendo por áudio', erro: 'Falha na sessão', desconectada: 'Desconectada' };
const MICROFONES = { desligado: 'Desligado', solicitando: 'Solicitando acesso', ativo: 'Ativo nesta aba', bloqueado: 'Bloqueado no navegador', indisponivel: 'Indisponível' };

/** Palco da sessão web. Os estados externos não comandam o núcleo desta aba. */
export class TelaAssistente {
  readonly elemento = el('section', undefined, 'assistente assistente-cinema assistente-sessao pagina-operacional');
  readonly nucleo = el('div', undefined, 'core-orbita assistente-core-orbita');
  private readonly estado = el('strong', undefined, 'assistente-estado');
  private readonly detalhe = el('p', undefined, 'nota assistente-detalhe');
  private readonly faixa = el('div', undefined, 'assistente-conexoes');
  private readonly trilha = el('div', undefined, 'assistente-trilha');
  private readonly sessao = el('span', undefined, 'status');
  private readonly microfone = el('span');
  private readonly sinal = el('span', 'Sem sinal de áudio disponível', 'nota');
  private readonly nivel = el('span', undefined, 'assistente-nivel-valor');
  private readonly progresso = el('p', undefined, 'assistente-processo');
  private readonly falar: HTMLButtonElement;
  private readonly ouvir: HTMLButtonElement;
  private readonly conexoes = el('details', undefined, 'assistente-contextos');
  private readonly resumoConexoes = el('summary');
  private readonly resumoEventos = el('summary');
  private readonly ultimas = botao('Ir à última mensagem', () => { this.transcricao.scrollTop = this.transcricao.scrollHeight; this.atualizarRolagem(); }, 'sutil');
  private ultimoEvento = '';
  private alturaSemEdicao = globalThis.visualViewport?.height ?? innerHeight;
  private readonly aoScroll = (): void => { this.atualizarRolagem(); };
  private readonly aoViewport = (): void => {
    if (this.destruida) return;
    const altura = globalThis.visualViewport?.height ?? innerHeight;
    const raiz = this.elemento.getRootNode();
    const editando = raiz instanceof ShadowRoot && this.compositor.contains(raiz.activeElement);
    const reduzida = altura < this.alturaSemEdicao - 120 || altura < 500;
    // O toque em Enviar transfere foco antes do click; não deslocar o alvo enquanto a altura continua reduzida.
    const compacto = innerWidth <= 900 && reduzida && (editando || this.elemento.dataset.edicaoCompacta === 'true');
    this.elemento.dataset.edicaoCompacta = String(compacto);
    if (!editando && !compacto) this.alturaSemEdicao = altura;
    if (compacto) this.compositor.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    this.atualizarRolagem();
  };
  private quadro?: number;
  private ultimoQuadro = 0;
  private destruida = false;
  private readonly visibilidade = (): void => { this.amostrar(); };

  constructor(private readonly voz: ControladorVoz, private readonly transcricao: HTMLElement, private readonly compositor: HTMLElement) {
    const cabecalho = el('header', undefined, 'cabecalho-assistente');
    cabecalho.append(el('h2', 'Conversa com a Luna'), el('p', 'Sessão neste navegador · histórico de até 100 mensagens', 'nota'));
    this.faixa.setAttribute('aria-label', 'Contextos de conexão');
    this.conexoes.append(this.resumoConexoes, this.faixa);
    const palco = el('div', undefined, 'assistente-palco');
    const painel = el('section', undefined, 'assistente-core-panel');
    const titulo = el('div', undefined, 'assistente-core-cabecalho'); titulo.append(el('span', 'NÚCLEO DA SESSÃO', 'telemetria-eyebrow'), el('span', 'NAVEGADOR', 'telemetria-eyebrow'));
    this.nucleo.dataset.lunaCore = 'true'; this.nucleo.dataset.coreRenderer = 'fallback';
    const marca = el('img'); marca.src = '/luna-painel/marca/logo/luna-symbol-master.png'; marca.alt = 'Símbolo orbital oficial da Luna'; marca.className = 'core-marca';
    this.nucleo.append(el('span', undefined, 'orbita orbita-a'), el('span', undefined, 'orbita orbita-b'), el('span', undefined, 'orbita orbita-c'), marca);
    const leitura = el('div', undefined, 'assistente-core-leitura'); leitura.setAttribute('role', 'status'); leitura.append(this.estado, this.detalhe);
    const audio = el('div', undefined, 'assistente-audio');
    const medidor = el('span', undefined, 'assistente-nivel'); medidor.setAttribute('aria-hidden', 'true'); medidor.append(this.nivel);
    audio.append(this.microfone, medidor, this.sinal);
    painel.append(titulo, this.nucleo, leitura, audio);
    const dialogo = el('section', undefined, 'assistente-dialogo');
    const tituloDialogo = el('header', undefined, 'assistente-dialogo-cabecalho'); tituloDialogo.append(el('span', 'CONVERSA NESTA ABA', 'telemetria-eyebrow'), this.sessao);
    this.progresso.setAttribute('role', 'status');
    this.falar = botao('Falar com a Luna', async () => { if (voz.emAndamento) voz.parar(); else await voz.iniciar(); }, 'primario');
    this.ouvir = botao('Ouvir resposta', async () => { await voz.ouvirResposta(); });
    const controles = el('div', undefined, 'assistente-controles'); controles.append(this.falar, this.ouvir);
    this.trilha.setAttribute('aria-label', 'Eventos e resultados da sessão');
    const eventos = el('details', undefined, 'assistente-eventos'); eventos.append(this.resumoEventos, this.trilha);
    this.ultimas.classList.add('assistente-ultimas'); this.ultimas.hidden = true;
    transcricao.tabIndex = 0; transcricao.setAttribute('aria-relevant', 'additions text');
    dialogo.append(tituloDialogo, transcricao, this.ultimas, this.progresso, compositor, controles);
    palco.append(painel, dialogo); this.elemento.append(cabecalho, this.conexoes, palco, eventos);
    document.addEventListener('visibilitychange', this.visibilidade);
    transcricao.addEventListener('scroll', this.aoScroll, { passive: true });
    this.elemento.addEventListener('focusin', this.aoViewport); this.elemento.addEventListener('focusout', this.aoViewport);
    globalThis.visualViewport?.addEventListener('resize', this.aoViewport);
    window.addEventListener('resize', this.aoViewport);
  }

  atualizar(cliente: ClienteLuna, detalhe: string, eventos: EventoLuna[], som: boolean): void {
    const observado = this.voz.observacao;
    this.elemento.dataset.estado = observado.estado;
    this.estado.textContent = ESTADOS[observado.estado]; this.detalhe.textContent = detalhe;
    this.sessao.textContent = ESTADOS[observado.estado];
    this.sessao.className = `status status-${observado.estado === 'erro' || observado.estado === 'desconectada' ? 'alerta' : 'neutro'}`;
    this.microfone.textContent = `MICROFONE · ${MICROFONES[observado.microfone]}`; this.microfone.dataset.estado = observado.microfone;
    this.progresso.hidden = !['conectando', 'processando', 'ferramenta'].includes(observado.estado);
    this.progresso.textContent = observado.estado === 'ferramenta' ? `Ferramenta em execução · ${detalhe}` : observado.estado === 'conectando' ? 'Aguardando confirmação da sessão…' : 'Aguardando a resposta da Luna…';
    this.falar.textContent = this.voz.emAndamento ? 'Encerrar conversa' : 'Falar com a Luna'; this.falar.disabled = !cliente.conectada && !this.voz.emAndamento;
    this.ouvir.hidden = !this.voz.audioPendente;
    this.faixa.replaceChildren();
    const contexto = (nome: string, valor: string, detalhe: string, tom: 'ok' | 'neutro' | 'alerta'): void => {
      const item = el('div', undefined, 'assistente-conexao'); item.append(el('span', nome, 'telemetria-eyebrow'), status(valor, tom), el('small', detalhe, 'nota')); this.faixa.append(item);
    };
    contexto('HOME ASSISTANT', cliente.conectada ? 'WebSocket conectado' : 'Sem conexão administrativa', 'Transporte autenticado desta aba', cliente.conectada ? 'ok' : 'alerta');
    const saude = cliente.estados;
    const assistente = atual(saude?.verificado_em, Date.now(), 60000) ? lista(saude?.servicos).find(item => item.id === 'assistente') : undefined;
    const conectado = observado.assistente === 'conectado';
    this.resumoConexoes.textContent = `Conexões e serviços · ${cliente.conectada ? 'HA conectado' : 'HA desconectado'}${conectado ? ' · Live confirmado' : ''}`;
    contexto('GEMINI LIVE', conectado ? 'Sessão web confirmada' : observado.assistente === 'conectando' ? 'Aguardando confirmação' : assistente?.disponivel === true ? 'Configurado · sem sessão web' : assistente?.disponivel === false ? 'Configuração indisponível' : 'Sem verificação recente', conectado ? 'Confirmação recebida nesta aba' : 'Configuração não comprova API ou cota', conectado ? 'ok' : 'neutro');
    const dados = cliente.dados;
    const ponte = dados?.disponivel === true && atual(dados.coletado_em) ? lista(dados.host.servicos).find(item => item.nome === 'aurora-ponte-voz.service') : undefined;
    contexto('PONTE FÍSICA / UBUNTU', ponte?.estado === 'active' ? 'Serviço ativo' : ponte ? `Serviço ${texto(ponte.estado, 'sem estado')}` : 'Sem observação recente', 'Escuta e fala físicas não são observadas aqui', ponte?.estado === 'active' ? 'neutro' : 'alerta');
    this.resumoEventos.textContent = eventos.length ? `Eventos da sessão · ${eventos.length} · ${eventos.at(-1)?.titulo}` : 'Eventos da sessão · nenhum registro';
    if (this.ultimoEvento !== eventos.at(-1)?.id) {
      this.ultimoEvento = eventos.at(-1)?.id ?? '';
      this.trilha.replaceChildren();
      if (!eventos.length) this.trilha.append(el('p', 'Nenhum evento nesta sessão.', 'nota'));
      for (const evento of eventos.slice(-5).reverse()) {
        const linha = el('article', undefined, 'assistente-evento'); linha.dataset.fase = evento.fase ?? evento.tipo;
        const fase = evento.fase === 'executando' ? 'EXECUÇÃO' : evento.fase === 'concluida' ? evento.confirmado ? 'CONFIRMADO' : 'RESULTADO RECEBIDO' : evento.tipo.toUpperCase();
        linha.append(el('span', fase, 'feed-tipo'), el('strong', evento.titulo), el('time', horario(evento.instante), 'nota'), el('p', evento.detalhe, 'nota'));
        this.trilha.append(linha);
      }
    }
    this.sinal.textContent = !som && observado.estado === 'respondendo' ? 'Saída silenciada neste navegador' : observado.audio === 'entrada' ? 'Nível real da entrada · RMS' : observado.audio === 'saida' ? 'Nível real da saída · RMS' : 'Sem sinal de áudio disponível';
    this.amostrar();
    this.atualizarRolagem();
  }

  atualizarRolagem(): void {
    const restante = this.transcricao.scrollHeight - this.transcricao.clientHeight - this.transcricao.scrollTop;
    // Mantém o espaço do controle estável; ele não ocupa a área das mensagens.
    this.ultimas.hidden = this.transcricao.scrollHeight <= this.transcricao.clientHeight + 8;
    this.ultimas.disabled = restante < 8;
    this.ultimas.textContent = restante < 8 ? 'Última mensagem visível' : 'Ir à última mensagem';
  }

  private amostrar(): void {
    if (this.quadro !== undefined) cancelAnimationFrame(this.quadro);
    this.quadro = undefined;
    if (this.destruida || document.hidden || !['ouvindo', 'respondendo'].includes(this.voz.estado)) { this.nivel.style.transform = 'scaleX(0)'; return; }
    const desenhar = (agora: number): void => {
      if (agora - this.ultimoQuadro >= 80) {
        this.ultimoQuadro = agora; this.nivel.style.transform = `scaleX(${this.voz.nivelAudio() ?? 0})`;
      }
      this.quadro = requestAnimationFrame(desenhar);
    };
    this.quadro = requestAnimationFrame(desenhar);
  }
  destruir(): void {
    this.destruida = true; if (this.quadro !== undefined) cancelAnimationFrame(this.quadro);
    document.removeEventListener('visibilitychange', this.visibilidade); this.transcricao.removeEventListener('scroll', this.aoScroll);
    this.elemento.removeEventListener('focusin', this.aoViewport); this.elemento.removeEventListener('focusout', this.aoViewport);
    globalThis.visualViewport?.removeEventListener('resize', this.aoViewport); window.removeEventListener('resize', this.aoViewport);
  }
}
