export type Registro = Record<string, unknown>;
export type Rota = 'visao-geral' | 'assistente' | 'infraestrutura' | 'servicos' | 'casa' | 'midia' | 'atividade';
export type EstadoLuna = 'inativa' | 'disponivel' | 'conectando' | 'ouvindo' | 'processando' | 'respondendo' | 'ferramenta' | 'erro' | 'desconectada';
export interface EstadoHA { entity_id?: string; state: string; attributes: Registro; last_updated?: string; last_reported?: string; }
export interface HassLuna {
  user?: { id: string; name?: string; is_admin?: boolean };
  connection?: { connected?: boolean };
  states: Record<string, EstadoHA>;
  callWS<T = unknown>(mensagem: Registro): Promise<T>;
}
export interface MensagemLuna { id: string; autor: 'usuario' | 'luna'; texto: string; instante: number; }
export interface EventoLuna { id: string; tipo: string; titulo: string; detalhe: string; instante: number; confirmado?: boolean; fase?: 'executando' | 'concluida'; }
export interface ObservacaoVoz {
  estado: EstadoLuna;
  microfone: 'desligado' | 'solicitando' | 'ativo' | 'bloqueado' | 'indisponivel';
  assistente: 'sem-sessao' | 'conectando' | 'conectado';
  audio: 'entrada' | 'saida' | 'sem-sinal';
  atualizadoEm: number;
}
export interface SnapshotLuna extends Registro {
  host: Registro;
  computadores: Record<string, Registro>;
  energia: Record<string, Registro>;
  permissoes: Registro;
  operacional: Registro;
  eventos: Registro[];
  coletado_em?: number | string;
  disponivel?: boolean;
}
export interface EstadoCentral extends Registro { luna?: Registro; midia?: Registro; casa?: Registro; capacidades?: Registro; }
export interface ContextoTela {
  conectada?: boolean;
  centralRecebidaEm?: number;
  dados: SnapshotLuna | null;
  central: EstadoCentral | null;
  historico: Registro[];
  vozEstado: EstadoLuna;
  vozDetalhe: string;
  hostSelecionado: 'homelab' | 'pc_principal';
  periodo: number;
  selecionarHost(alvo: 'homelab' | 'pc_principal'): void;
  selecionarPeriodo(horas: number): Promise<void>;
  acao(nome: string, dados?: Registro): Promise<unknown>;
  navegar(rota: Rota): void;
  avisar(texto: string, erro?: boolean): void;
}
export interface OpcaoMidia { indice: number; titulo: string; ano?: number; temporada?: number; episodio?: number; }
export interface RevisaoMidia { id: string; tipo: string; titulo: string; temporada?: number; episodio?: number; expira_em: number; }
export interface ResultadoMidia extends Registro { estado?: string; confirmado?: boolean; resposta?: string; opcoes?: OpcaoMidia[]; revisao?: RevisaoMidia; }
