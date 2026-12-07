/** Um controlador por aplicação; navegar não recria captura, áudio ou sessão. */
import { SessaoAssistente } from '../sessao-assistente.js';
import { comPrazo, extrairResposta } from '../sessao-assist.js';
import { PresencaAudio } from '../audio-presenca.js';
import type { EstadoLuna, EventoLuna, HassLuna, MensagemLuna, ObservacaoVoz } from './tipos.js';

interface ObservadoresVoz {
  aoEstado(estado: EstadoLuna, detalhe: string): void;
  aoMensagens(mensagens: MensagemLuna[]): void;
  aoEvento(evento: EventoLuna): void;
}

const objeto = (valor: unknown): Record<string, unknown> =>
  valor !== null && typeof valor === 'object' && !Array.isArray(valor)
    ? valor as Record<string, unknown> : {};
const texto = (valor: unknown): string => typeof valor === 'string' ? valor : '';
const nomesFerramentas: Readonly<Record<string, string>> = {
  controlar_iluminacao: 'Iluminação', ativar_cena: 'Cena do ambiente', consultar_estados: 'Consultar ambiente',
  reproduzir_filme: 'Reproduzir filme', pesquisar_filme: 'Pesquisar filme', controlar_filme: 'Controlar filme',
  reproduzir_serie: 'Reproduzir série', controlar_serie: 'Controlar série', continuar_serie: 'Continuar série',
  continuar_filme: 'Continuar filme', proximo_episodio: 'Próximo episódio', consultar_ultima_serie: 'Última série',
  controlar_volume_tv: 'Volume da TV', gerenciar_computadores: 'Computadores', consultar_homelab: 'Consultar HomeLab',
  gerenciar_agenda: 'Agenda', gerenciar_memoria: 'Memória autorizada', propor_regra: 'Regra de alerta',
  energia_computadores: 'Controle de energia', preparar_kodi: 'Consultar Kodi',
};

export class ControladorVoz {
  private hass: HassLuna | undefined;
  private usuario: string | undefined;
  private conexao: HassLuna['connection'];
  private conectada = false;
  private administradora = false;
  private sessaoLive: SessaoAssistente | undefined;
  private cancelarTexto?: () => void;
  private textoDespachado = false;
  private conversa: string | undefined;
  private estadoAtual: EstadoLuna = 'inativa';
  private detalheAtual = 'Conecte uma sessão do Home Assistant para conversar.';
  private historico: MensagemLuna[] = [];
  private readonly fragmentos = new Map<string, MensagemLuna>();
  private readonly audio = document.createElement('audio');
  private readonly presenca = new PresencaAudio(this.audio);
  private epoca = 0;
  private epocaAudio = 0;
  private sequencia = 0;
  private ocupada = false;
  private destruida = false;
  private som = true;
  private pendenteAudio = false;
  private microfone: ObservacaoVoz['microfone'] = 'desligado';
  private assistente: ObservacaoVoz['assistente'] = 'sem-sessao';
  private entrada?: AnalyserNode;
  private saida?: AnalyserNode;
  private amostras?: Uint8Array<ArrayBuffer>;
  private ferramenta?: string;
  private reproduzindoLive = false;
  private atualizadoEm = Date.now();

  constructor(private readonly observadores: ObservadoresVoz) {
    this.audio.preload = 'none';
    this.audio.onplaying = () => {
      if (this.destruida || !this.audio.getAttribute('src')) return;
      this.pendenteAudio = false;
      if (this.estadoAtual === 'erro' || !this.pronta()) { this.definirEstado(this.estadoAtual, this.detalheAtual); return; }
      this.definirEstado('respondendo', this.som ? 'A Luna está respondendo neste navegador.' : 'Resposta com som desligado.');
    };
    const terminar = (): void => {
      if (this.destruida || !this.audio.getAttribute('src')) return;
      if (this.estadoAtual === 'erro' || this.estadoAtual === 'desconectada') return;
      if (this.ocupada) this.definirEstado('processando', 'Concluindo a resposta recebida.');
      else this.definirDisponibilidade();
    };
    this.audio.onended = terminar;
    this.audio.onpause = terminar;
    this.audio.onerror = () => {
      if (this.destruida || !this.audio.getAttribute('src')) return;
      this.pendenteAudio = false;
      this.definirEstado('erro', 'Não foi possível reproduzir o áudio. A resposta continua disponível no texto.');
      this.registrar('erro', 'Áudio indisponível', 'A resposta pode ser lida na conversa.');
    };
  }

  get ativa(): boolean { return this.sessaoLive !== undefined && !this.sessaoLive.encerrada; }
  get emAndamento(): boolean { return this.ocupada; }
  get estado(): EstadoLuna { return this.estadoAtual; }
  get mensagens(): MensagemLuna[] { return this.historico.map(mensagem => ({ ...mensagem })); }
  get audioPendente(): boolean { return this.pendenteAudio; }
  get observacao(): ObservacaoVoz {
    return { estado: this.estadoAtual, microfone: this.microfone, assistente: this.assistente,
      audio: this.analisadorAtual() ? this.estadoAtual === 'ouvindo' ? 'entrada' : 'saida' : 'sem-sinal', atualizadoEm: this.atualizadoEm };
  }

  private analisadorAtual(): AnalyserNode | undefined {
    if (this.estadoAtual === 'ouvindo' && this.microfone === 'ativo') return this.entrada;
    if (this.estadoAtual === 'respondendo' && this.som && !this.pendenteAudio) return this.reproduzindoLive ? this.saida : this.presenca.analisador;
    return undefined;
  }

  /** RMS local do sinal existente: nunca abre microfone, cria áudio ou guarda amostras. */
  readonly nivelAudio = (): number | null => {
    const analisador = this.analisadorAtual();
    if (!analisador || analisador.context.state !== 'running') return null;
    try {
      if (this.amostras?.length !== analisador.fftSize) this.amostras = new Uint8Array(analisador.fftSize);
      analisador.getByteTimeDomainData(this.amostras);
      let energia = 0;
      for (const valor of this.amostras) energia += ((valor - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(energia / this.amostras.length) * 3);
    } catch { return null; }
  };

  atualizar(hass: HassLuna | undefined): void {
    if (this.destruida) return;
    const usuario = hass?.user?.id;
    const identidadeMudou = usuario !== this.usuario;
    const conexaoMudou = this.conexao !== undefined && this.conexao !== hass?.connection;
    const reconectou = !this.conectada && hass?.connection?.connected === true;
    const administracaoRevogada = this.administradora && hass?.user?.is_admin !== true;
    this.hass = hass;
    this.conexao = hass?.connection;
    this.conectada = hass?.connection?.connected === true;
    this.administradora = hass?.user?.is_admin === true;
    if (identidadeMudou || conexaoMudou || administracaoRevogada || hass?.connection?.connected === false) {
      this.encerrarMotores();
      if (identidadeMudou || conexaoMudou || administracaoRevogada) {
        this.historico = [];
        this.conversa = undefined;
        this.notificarMensagens();
      }
    }
    this.usuario = usuario;
    if (!this.ocupada && this.audio.paused && (identidadeMudou || conexaoMudou || reconectou ||
        !this.pronta() || (this.estadoAtual !== 'erro' && !this.pendenteAudio))) this.definirDisponibilidade();
  }

  private pronta(): boolean {
    return !this.destruida && Boolean(this.hass?.user?.id) && this.hass?.user?.is_admin === true && this.hass?.connection?.connected === true;
  }

  private definirEstado(estado: EstadoLuna, detalhe: string): void {
    if (this.destruida) return;
    this.estadoAtual = estado;
    this.detalheAtual = detalhe;
    this.atualizadoEm = Date.now();
    this.observadores.aoEstado(estado, detalhe);
  }

  private definirDisponibilidade(): void {
    if (!this.hass?.user?.id) this.definirEstado('inativa', 'Conecte uma sessão do Home Assistant para conversar.');
    else if (this.hass.user.is_admin !== true) this.definirEstado('inativa', 'Esta conversa exige autorização administrativa ativa.');
    else if (!this.pronta()) this.definirEstado('desconectada', 'Conexão interrompida. Confira o resultado das ações antes de repetir.');
    else this.definirEstado('disponivel', 'Pronta para iniciar uma conversa neste navegador.');
  }

  private identificador(): string { return `voz-${Date.now()}-${++this.sequencia}`; }

  private registrar(tipo: string, titulo: string, detalhe: string, confirmado?: boolean, fase?: EventoLuna['fase']): void {
    this.observadores.aoEvento({ id: this.identificador(), tipo, titulo, detalhe, instante: Date.now() / 1000,
      ...(confirmado === undefined ? {} : { confirmado }), ...(fase ? { fase } : {}) });
  }

  private notificarMensagens(): void { this.observadores.aoMensagens(this.mensagens); }

  private adicionar(autor: 'usuario' | 'luna', conteudo: string): MensagemLuna | undefined {
    if (!conteudo) return undefined;
    const mensagem: MensagemLuna = { id: this.identificador(), autor, texto: conteudo.slice(0, 12000), instante: Date.now() / 1000 };
    this.historico.push(mensagem);
    if (this.historico.length > 100) this.historico.shift();
    this.notificarMensagens();
    return mensagem;
  }

  async iniciar(): Promise<void> {
    if (!this.pronta() || !this.hass) { this.definirDisponibilidade(); return; }
    if (this.ocupada) return;
    const epoca = this.epoca;
    this.pararAudio();
    this.fragmentos.clear();
    this.ocupada = true;
    this.microfone = 'solicitando'; this.assistente = 'conectando';
    void this.observarPermissao(this.epoca);
    this.definirEstado('conectando', 'Preparando conexão e permissão do microfone.');
    const sessao = new SessaoAssistente(this.hass, evento => {
      if (epoca !== this.epoca || this.sessaoLive !== sessao) return;
      this.receberLive(evento, sessao);
    });
    this.sessaoLive = sessao;
    try {
      // O motor resume o AudioContext dentro do gesto, antes de aguardar rede.
      await sessao.iniciar({ audio: this.som });
    } catch (erro: unknown) {
      if (epoca === this.epoca) {
        if (this.microfoneBloqueado) this.microfone = 'bloqueado';
        this.falhar(erro, 'A conversa foi interrompida. Confira o resultado das ações antes de repetir.');
        void this.observarPermissao(epoca, true);
      }
    } finally {
      if (epoca === this.epoca && this.sessaoLive === sessao) {
        this.sessaoLive = undefined;
        this.ocupada = false;
        this.limparObservacao();
        this.fragmentos.clear();
        if (this.estadoAtual !== 'erro') this.definirDisponibilidade();
        else this.definirEstado(this.estadoAtual, this.detalheAtual);
      }
    }
  }

  private receberLive(valor: unknown, sessao: SessaoAssistente): void {
    const evento = objeto(valor);
    const retomar = (): void => {
      if (this.ferramenta) this.definirEstado('ferramenta', this.ferramenta);
      else if (this.reproduzindoLive) this.definirEstado('respondendo', this.som ? 'Áudio em reprodução neste navegador.' : 'Reprodução silenciada neste navegador.');
      else if (sessao.capturando) this.definirEstado('ouvindo', 'Microfone ativo neste navegador. Fale naturalmente.');
      else this.definirEstado('processando', 'Aguardando o próximo evento da sessão.');
    };
    switch (evento['tipo']) {
      case 'pronto': this.assistente = 'conectado'; retomar(); break;
      case 'captura':
        this.microfone = 'ativo'; this.assistente = 'conectado';
        this.entrada = this.lerAnalisador(evento['analisador']); retomar(); break;
      case 'reproducao':
        this.reproduzindoLive = evento['falando'] === true;
        this.saida = this.lerAnalisador(evento['analisador']); retomar();
        break;
      case 'interrompido':
        for (const chave of this.fragmentos.keys()) if (chave.startsWith('luna:')) this.fragmentos.delete(chave);
        this.reproduzindoLive = false; retomar();
        break;
      case 'transcricao': {
        const autor = evento['autor'] === 'usuario' ? 'usuario' : evento['autor'] === 'aurora' ? 'luna' : undefined;
        const parte = texto(evento['texto']);
        if (!autor || !parte) break;
        const chave = `${autor}:${texto(evento['turno_id']) || 'legado'}`;
        const mensagem = this.fragmentos.get(chave);
        if (mensagem && this.historico.includes(mensagem)) {
          mensagem.texto = (mensagem.texto + parte).slice(0, 12000);
          this.notificarMensagens();
        } else {
          const nova = this.adicionar(autor, parte);
          if (nova) this.fragmentos.set(chave, nova);
        }
        if (autor === 'usuario' && !this.reproduzindoLive && !this.ferramenta) this.definirEstado('processando', 'A Luna recebeu sua fala.');
        break;
      }
      case 'acao': {
        const nome = nomesFerramentas[texto(evento['nome'])] ?? 'Ferramenta da Luna';
        if (evento['tardio'] === true) {
          const resultado = objeto(evento['resultado']);
          this.registrar('ferramenta', nome, texto(resultado['resposta']) || 'Resultado tardio; consulte o estado atual.',
            resultado['confirmado'] === true, 'concluida');
          break;
        }
        if (evento['estado'] === 'executando') {
          if (this.ferramenta === nome) break;
          this.ferramenta = nome;
          this.definirEstado('ferramenta', nome);
          this.registrar('ferramenta', nome, 'Execução informada pela sessão web.', undefined, 'executando');
        } else if (evento['estado'] === 'concluida') {
          if (this.ferramenta === nome) this.ferramenta = undefined;
          const resultado = objeto(evento['resultado']);
          const confirmado = resultado['confirmado'] === true;
          const detalhe = texto(resultado['resposta']) || texto(resultado['mensagem']) || 'A ferramenta devolveu um resultado. Confira o estado informado.';
          this.registrar('ferramenta', nome, detalhe.slice(0, 1000), confirmado, 'concluida');
          retomar();
        }
        break;
      }
      case 'turno_concluido':
        this.fragmentos.clear();
        retomar();
        break;
      case 'fim': this.limparObservacao(); this.definirEstado('disponivel', texto(evento['mensagem']) || 'Conversa encerrada.'); break;
    }
  }

  async enviarTexto(conteudo: string): Promise<void> {
    const pedido = conteudo.trim();
    if (!pedido) return;
    if (pedido.length > 1000) { this.registrar('aviso', 'Mensagem muito extensa', 'Use até 1.000 caracteres por mensagem. O conteúdo não foi enviado.'); return; }
    if (!this.pronta() || !this.hass) { this.definirDisponibilidade(); return; }
    if (this.ocupada) { this.registrar('aviso', 'Conversa em andamento', 'Encerre a voz ou aguarde a resposta antes de enviar outra mensagem.'); return; }
    const epoca = this.epoca, hass = this.hass, conversa = this.conversa;
    this.pararAudio();
    this.ocupada = true;
    this.definirEstado('processando', 'Aguardando resposta do Assistente. Mensagens digitadas recebem resposta somente em texto.');
    this.adicionar('usuario', pedido);
    let cancelar: () => void = () => {};
    const cancelamento = new Promise<never>((_, rejeitar) => {
      cancelar = () => { rejeitar(new Error('Consulta encerrada neste navegador.')); };
    });
    this.cancelarTexto = cancelar;
    this.textoDespachado = false;
    try {
      const recebido = await comPrazo(Promise.race([
        Promise.resolve().then(() => {
          if (epoca !== this.epoca || !this.pronta()) throw new Error('A sessão mudou antes do envio.');
          this.textoDespachado = true;
          return hass.callWS({ type: 'aurora_conversa/texto_assistente', texto: pedido,
            ...(conversa ? { conversation_id: conversa } : {}) });
        }), cancelamento,
      ]), 100000, 'A resposta não chegou no prazo. Confira o resultado das ações antes de repetir; o pedido não será reenviado automaticamente.');
      if (epoca !== this.epoca || this.destruida) return;
      const resposta = extrairResposta(recebido);
      if (typeof resposta.conversa === 'string' && resposta.conversa.length > 0 && resposta.conversa.length <= 128) this.conversa = resposta.conversa;
      if (typeof resposta.texto === 'string' && resposta.texto) this.adicionar('luna', resposta.texto);
      else { this.falhar(undefined, 'Não recebi uma resposta em texto do Assistente. Confira o resultado antes de repetir.'); return; }
      if (resposta.erro) this.definirEstado('erro', resposta.texto || 'A Luna não confirmou a execução do pedido.');
    } catch (erro: unknown) {
      if (epoca === this.epoca) this.falhar(erro, 'Não confirmei a conclusão da conversa. Confira o estado antes de repetir.');
    } finally {
      if (epoca === this.epoca && this.cancelarTexto === cancelar) {
        this.cancelarTexto = undefined;
        this.textoDespachado = false;
        this.ocupada = false;
        if (this.estadoAtual !== 'erro') this.definirDisponibilidade();
        else this.definirEstado(this.estadoAtual, this.detalheAtual);
      }
    }
  }

  private falhar(erro: unknown, alternativa: string): void {
    this.entrada = this.saida = undefined; this.reproduzindoLive = false; this.ferramenta = undefined;
    this.assistente = 'sem-sessao';
    if (this.microfone === 'solicitando') this.microfone = this.microfoneBloqueado ? 'bloqueado' : 'indisponivel';
    else if (this.microfone === 'ativo') this.microfone = 'desligado';
    const detalhe = erro instanceof Error && erro.message ? erro.message.slice(0, 1000) : alternativa;
    this.definirEstado('erro', detalhe);
    this.registrar('erro', 'Conversa não concluída', detalhe, false);
  }

  async ouvirResposta(): Promise<void> {
    if (this.destruida || !this.audio.getAttribute('src')) return;
    const epoca = this.epocaAudio;
    void this.presenca.preparar();
    try {
      await this.audio.play();
      if (epoca === this.epocaAudio) this.pendenteAudio = false;
    } catch {
      if (epoca !== this.epocaAudio || this.destruida) return;
      this.pendenteAudio = true;
      this.definirEstado('disponivel', 'Toque em Ouvir resposta para liberar o áudio neste navegador.');
      this.registrar('audio', 'Áudio aguardando um toque', 'A resposta está disponível no texto.');
    }
  }

  definirSom(ativo: boolean): void {
    this.som = ativo;
    this.audio.muted = !ativo;
    this.sessaoLive?.reproducao.definirSom(ativo);
    this.definirEstado(this.estadoAtual, this.detalheAtual);
  }

  private microfoneBloqueado = false;
  private revisaoPermissao = 0;
  private async observarPermissao(epoca: number, aposFalha = false): Promise<void> {
    const revisao = ++this.revisaoPermissao;
    try {
      const permissao = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
      if (epoca !== this.epoca || this.destruida || revisao !== this.revisaoPermissao) return;
      this.microfoneBloqueado = permissao?.state === 'denied';
      if (aposFalha && this.estadoAtual === 'erro' && permissao) {
        if (this.microfoneBloqueado) this.microfone = 'bloqueado';
        else if (this.microfone === 'bloqueado') this.microfone = 'indisponivel';
        this.definirEstado(this.estadoAtual, this.detalheAtual);
      }
    } catch { /* Ausência da Permissions API não permite inferir bloqueio. */ }
  }
  private lerAnalisador(valor: unknown): AnalyserNode | undefined {
    return valor && typeof (valor as AnalyserNode).getByteTimeDomainData === 'function' ? valor as AnalyserNode : undefined;
  }
  private limparObservacao(): void {
    this.entrada = this.saida = undefined; this.amostras = undefined; this.ferramenta = undefined;
    this.reproduzindoLive = false; this.assistente = 'sem-sessao';
    if (this.microfone !== 'bloqueado' && this.microfone !== 'indisponivel') this.microfone = 'desligado';
  }

  private pararAudio(): void {
    this.epocaAudio++;
    this.pendenteAudio = false;
    this.audio.removeAttribute('src');
    this.audio.pause();
    this.audio.load();
  }

  private encerrarMotores(): void {
    this.epoca++;
    const live = this.sessaoLive, cancelarTexto = this.cancelarTexto;
    this.sessaoLive = undefined;
    this.cancelarTexto = undefined;
    this.textoDespachado = false;
    this.ocupada = false;
    this.fragmentos.clear();
    this.limparObservacao();
    live?.interromper();
    cancelarTexto?.();
    this.pararAudio();
  }

  parar(): void {
    const textoDespachado = this.textoDespachado;
    this.encerrarMotores();
    this.definirDisponibilidade();
    if (textoDespachado && !this.destruida) this.registrar('aviso', 'Espera por resposta encerrada',
      'Isso não confirma o cancelamento de ações já enviadas ao servidor. Confira o resultado antes de repetir.', false);
  }

  destruir(): void {
    if (this.destruida) return;
    this.encerrarMotores();
    this.audio.onplaying = this.audio.onended = this.audio.onpause = this.audio.onerror = null;
    this.presenca.destruir();
    this.destruida = true;
    this.estadoAtual = 'inativa';
    this.hass = undefined;
    this.conversa = undefined;
    this.historico = [];
  }
}
