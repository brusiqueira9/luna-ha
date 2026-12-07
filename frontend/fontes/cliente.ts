import type { EstadoCentral, HassLuna, Registro, SnapshotLuna } from './tipos.js';
import { instante, lista, objeto } from './dom.js';

const registro = (valor: unknown): boolean => valor !== null && typeof valor === 'object' && !Array.isArray(valor);

function lerSnapshot(valor: unknown): SnapshotLuna {
  const resposta = objeto(valor);
  if (!registro(valor) || typeof resposta.disponivel !== 'boolean' || !registro(resposta.host) || !registro(resposta.computadores)) {
    throw new Error('Resposta da plataforma inválida.');
  }
  return { ...resposta, host: objeto(resposta.host), computadores: objeto(resposta.computadores) as Record<string, Registro>,
    energia: objeto(resposta.energia) as Record<string, Registro>, permissoes: objeto(resposta.permissoes),
    operacional: objeto(resposta.operacional), eventos: lista(resposta.eventos) };
}

function lerCentral(valor: unknown): EstadoCentral {
  const resposta = objeto(valor);
  if (!registro(valor) || typeof resposta.operacao_pendente !== 'boolean' ||
      !['luna', 'midia', 'casa', 'capacidades'].every(chave => registro(resposta[chave]))) {
    throw new Error('Resposta da central inválida.');
  }
  return resposta;
}

function lerEstados(valor: unknown): Registro {
  const resposta = objeto(valor);
  if (!registro(valor) || typeof resposta.verificado_em !== 'string' || instante(resposta.verificado_em) === null || !Array.isArray(resposta.servicos)) {
    throw new Error('Resposta da saúde inválida.');
  }
  return { ...resposta, servicos: lista(resposta.servicos) };
}

/** Consultas podem ser repetidas; comandos nunca são reenviados automaticamente. */
export class ClienteLuna {
  dados: SnapshotLuna | null = null;
  central: EstadoCentral | null = null;
  private estadosAtuais: Registro | null = null;
  historico: Registro[] = [];
  erro = '';
  private readonly erros = new Map<string, string>();
  private recebidoCentral = 0;
  private hass?: HassLuna;
  private identidade = '';
  private conexao?: HassLuna['connection'];
  private prontaAnterior = false;
  private epoca = 0;
  private consultas = new Map<string, Promise<void>>();
  private pedidoHistorico = 0;
  private operando = false;
  private incerta = false;
  private relogio?: ReturnType<typeof setInterval>;
  private contador = 0;
  private readonly visibilidade = (): void => { if (!document.hidden) void this.atualizar(); };

  constructor(private readonly mudou: () => void) {}
  iniciar(): void {
    if (this.relogio) return;
    document.addEventListener('visibilitychange', this.visibilidade);
    this.relogio = setInterval(() => {
      if (document.hidden) return;
      this.contador++;
      void this.consultar('central');
      if (this.contador % 6 === 0) { void this.consultar('plataforma'); void this.consultar('estado'); }
    }, 5000);
  }
  definirHass(hass: HassLuna | undefined): void {
    const identidade = hass?.user?.id ?? '';
    const mudou = identidade !== this.identidade || this.conexao !== hass?.connection;
    const pronta = hass?.connection?.connected === true && hass.user?.is_admin === true;
    const caiu = this.prontaAnterior && !pronta;
    const reconectou = !this.prontaAnterior && pronta;
    this.hass = hass;
    this.conexao = hass?.connection;
    this.prontaAnterior = pronta;
    if (mudou || caiu) {
      this.epoca++;
      this.consultas = new Map();
      this.pedidoHistorico++;
      this.dados = null; this.central = null; this.estadosAtuais = null; this.historico = [];
      this.identidade = identidade;
      this.erro = ''; this.erros.clear(); this.recebidoCentral = 0; this.incerta = this.operando;
      this.mudou();
    }
    if (hass?.connection?.connected === false) {
      this.erros.set('conexao', 'Conexão interrompida. Atualize o estado após reconectar.');
      this.erro = [...this.erros.values()].join(' ');
      this.mudou();
    }
    if (mudou || reconectou) {
      if (pronta) { this.erros.delete('conexao'); this.erro = [...this.erros.values()].join(' '); }
      void this.atualizar();
    }
  }
  get conectada(): boolean { return this.hass?.connection?.connected === true && Boolean(this.hass.user?.is_admin); }
  get estados(): Registro | null { return this.estadosAtuais; }
  get instanteCentral(): number { return this.recebidoCentral; }
  get aguardandoResultado(): boolean { return this.operando || this.central?.operacao_pendente === true; }
  get exigeConferencia(): boolean { return this.incerta; }
  get bloqueada(): boolean { return !this.conectada || !this.central || this.operando || this.incerta || this.central.operacao_pendente === true || Date.now() - this.recebidoCentral > 15000; }

  async atualizar(): Promise<void> {
    await Promise.allSettled([this.consultar('plataforma'), this.consultar('central'), this.consultar('estado')]);
  }
  private consultar(tipo: 'plataforma' | 'central' | 'estado'): Promise<void> {
    if (!this.conectada || !this.hass) return Promise.resolve();
    const pendente = this.consultas.get(tipo);
    if (pendente) return pendente;
    const epoca = this.epoca, conjunto = this.consultas, hass = this.hass;
    const consulta = Promise.resolve().then(async () => {
      try {
        if (epoca !== this.epoca || !this.conectada) return;
        const resposta = await hass.callWS(tipo === 'estado' ? { type: 'aurora_conversa/estado' } : { type: `aurora_conversa/${tipo}`, acao: 'consultar', dados: {} });
        if (epoca !== this.epoca || !this.conectada) return;
        if (tipo === 'plataforma') this.dados = lerSnapshot(resposta);
        else if (tipo === 'central') { this.central = lerCentral(resposta); this.recebidoCentral = Date.now(); }
        else this.estadosAtuais = lerEstados(resposta);
        this.erros.delete(tipo); this.erro = [...this.erros.values()].join(' ');
        this.mudou();
      } catch {
        if (epoca === this.epoca) {
          if (tipo === 'central') { this.central = null; this.recebidoCentral = 0; }
          else if (tipo === 'estado') this.estadosAtuais = null;
          else if (this.dados) this.dados = { ...this.dados, disponivel: false };
          this.erros.set(tipo, `Não foi possível atualizar ${tipo === 'central' ? 'o Home Assistant' : tipo === 'estado' ? 'a saúde das integrações' : 'o HomeLab'}.`);
          this.erro = [...this.erros.values()].join(' '); this.mudou();
        }
      } finally { conjunto.delete(tipo); }
    });
    conjunto.set(tipo, consulta);
    return consulta;
  }
  async conferir(): Promise<void> {
    const epoca = this.epoca;
    await this.atualizar();
    const falhaEssencial = ['plataforma', 'central', 'conexao'].some(chave => this.erros.has(chave));
    if (epoca === this.epoca && this.conectada && !falhaEssencial && this.central && this.dados &&
        this.central.operacao_pendente === false && !this.operando) this.incerta = false;
    this.mudou();
  }
  async carregarHistorico(horas: number): Promise<void> {
    if (!this.conectada || !this.hass) return;
    if (!Number.isInteger(horas) || horas < 1 || horas > 168) throw new Error('Período inválido.');
    const epoca = this.epoca, pedido = ++this.pedidoHistorico;
    this.historico = [];
    const pendente = this.consultas.get('historico');
    if (pendente) await pendente;
    if (epoca !== this.epoca || pedido !== this.pedidoHistorico || !this.conectada || !this.hass) return;
    const conjunto = this.consultas, hass = this.hass;
    const consulta = Promise.resolve().then(async () => {
      try {
        if (epoca !== this.epoca || !this.conectada) return;
        const retorno = objeto(await hass.callWS({ type: 'aurora_conversa/plataforma', acao: 'historico', dados: { horas } }));
        if (!Array.isArray(retorno.amostras)) throw new Error('Histórico inválido.');
        if (epoca === this.epoca && pedido === this.pedidoHistorico && this.conectada) {
          this.historico = lista(retorno.amostras); this.erros.delete('historico');
          this.erro = [...this.erros.values()].join(' '); this.mudou();
        }
      } catch {
        if (epoca === this.epoca && pedido === this.pedidoHistorico) {
          this.historico = []; this.erros.set('historico', 'Histórico indisponível nesta consulta.');
          this.erro = [...this.erros.values()].join(' '); this.mudou();
        }
      } finally { conjunto.delete('historico'); }
    });
    conjunto.set('historico', consulta);
    await consulta;
  }
  async comando(canal: 'central' | 'plataforma', acao: string, dados: Registro): Promise<Registro> {
    if (this.bloqueada || !this.hass) throw new Error('Aguarde a operação atual ou confira o estado antes de repetir.');
    this.operando = true; this.mudou();
    const epoca = this.epoca, hass = this.hass;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    // O transporte permanece ocupado até resolver, mesmo se o prazo visual expirar.
    const transporte = Promise.resolve().then(() => {
      if (epoca !== this.epoca || !this.conectada) throw new Error('A conexão mudou antes do envio. Confira o estado.');
      return hass.callWS({ type: `aurora_conversa/${canal}`, acao, dados });
    });
    void transporte.then(() => undefined, () => undefined).finally(() => { this.operando = false; this.mudou(); });
    try {
      const resposta = objeto(await Promise.race([transporte, new Promise<never>((_, rejeitar) => {
        prazo = setTimeout(() => rejeitar(new Error('Prazo encerrado. Confira o estado; o comando não será repetido.')), 115000);
      })]));
      if (epoca !== this.epoca) throw new Error('A conexão mudou durante a solicitação. Confira o estado.');
      if (resposta.estado === 'resultado_incerto' || resposta.estado === 'indeterminado') this.incerta = true;
      return resposta;
    } catch (erro) { this.incerta = true; throw erro; }
    finally { clearTimeout(prazo); void this.atualizar(); }
  }
  destruir(): void {
    clearInterval(this.relogio); this.relogio = undefined;
    document.removeEventListener('visibilitychange', this.visibilidade);
    this.epoca++; this.hass = undefined; this.dados = null; this.central = null; this.estadosAtuais = null; this.historico = [];
    this.consultas = new Map(); this.pedidoHistorico++; this.recebidoCentral = 0;
    this.identidade = ''; this.conexao = undefined; this.prontaAnterior = false;
    this.erros.clear(); this.erro = '';
  }
}
