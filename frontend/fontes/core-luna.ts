import type { EstadoLuna } from './tipos.js';

export interface EstadoNucleoLuna {
  mode: 'idle' | 'connecting' | 'listening' | 'processing' | 'speaking' | 'action' | 'confirming' | 'unavailable';
  health: 'healthy' | 'degraded' | 'offline' | 'unknown';
  activityLevel: number | null;
  updatedAt: string | null;
  lerNivelAudio?: () => number | null;
  visivel?: boolean;
  apresentacao?: 'sessao' | 'operacional';
  eventoOperacional?: string;
  eventoConfiavel?: boolean;
  cargaOperacional?: number | null;
}

interface ModuloNucleo {
  montarNucleoLuna(host: HTMLElement, estado: EstadoNucleoLuna): { atualizar(estado: EstadoNucleoLuna): void; destruir(): void };
  montarMovimentoOperacional(raiz: HTMLElement): { atualizar(chave?: string, confiavel?: boolean): void; destruir(): void };
}

export interface ControleNucleoLuna {
  atualizar(estado: EstadoNucleoLuna): void;
  destruir(): void;
}

const estadoInicial: EstadoNucleoLuna = { mode: 'idle', health: 'unknown', activityLevel: null, updatedAt: null };

/** A central observa infraestrutura; nenhum estado ou analisador de voz atravessa este limite. */
export function normalizarEstadoNucleo(estado: EstadoNucleoLuna): EstadoNucleoLuna {
  if (estado.apresentacao !== 'operacional') return estado;
  const carga = estado.cargaOperacional;
  return { ...estado, mode: estado.health === 'offline' || estado.mode === 'unavailable' ? 'unavailable' : estado.mode === 'connecting' ? 'connecting' : 'idle',
    lerNivelAudio: undefined, activityLevel: null,
    cargaOperacional: typeof carga === 'number' && Number.isFinite(carga) && carga >= 0 && carga <= 1 ? carga : null };
}

function movimentoReduzido(host: HTMLElement): boolean {
  const raiz = host.getRootNode();
  const elemento = raiz instanceof ShadowRoot ? raiz.querySelector('.movimento-reduzido') : undefined;
  return Boolean(elemento) ||
    globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function motivoCapacidade(host: HTMLElement): string | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 'ambiente-incompativel';
  if (movimentoReduzido(host)) return 'movimento-reduzido';
  if (window.innerWidth < 640 || host.getBoundingClientRect().width < 180) return 'tela-compacta';
  return null;
}

function capacidadePermitida(host: HTMLElement): boolean { return motivoCapacidade(host) === null; }

function suportaWebGL(host: HTMLElement): boolean {
  if (!capacidadePermitida(host)) return false;
  const canvas = document.createElement('canvas');
  try {
    const contexto = canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'default' });
    contexto?.getExtension('WEBGL_lose_context')?.loseContext();
    return contexto !== null;
  } catch { return false; }
}

function urlModulo(): string { return new URL('./core/luna-core.js', import.meta.url).href; }

/** Só reutiliza o chunk já solicitado pelo núcleo desktop; mobile continua sem esse custo. */
export async function carregarMovimentoOperacional(raiz: HTMLElement): Promise<ReturnType<ModuloNucleo['montarMovimentoOperacional']> | undefined> {
  const host = raiz.querySelector<HTMLElement>('[data-luna-core]');
  if (!host || host.dataset.coreRenderer !== 'webgl' || !capacidadePermitida(host)) return;
  const modulo = await import(urlModulo()) as unknown as ModuloNucleo;
  if (!raiz.isConnected || host.dataset.coreRenderer !== 'webgl' || !capacidadePermitida(host)) return;
  return modulo.montarMovimentoOperacional(raiz);
}

export function montarNucleoLuna(host: HTMLElement, inicial = estadoInicial): ControleNucleoLuna {
  let estado = normalizarEstadoNucleo(inicial);
  let cancelado = false;
  let carregado = false;
  let controle: ReturnType<ModuloNucleo['montarNucleoLuna']> | undefined;
  let observador: IntersectionObserver | undefined;
  let visivel = true;
  let geracao = 0;
  let webglDisponivel: boolean | undefined;
  const preferencia = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const largura = globalThis.matchMedia?.('(min-width: 640px)');
  let prazoInicial: ReturnType<typeof setTimeout> | undefined;
  host.dataset.coreRenderer = 'fallback';
  const marcarFallback = (motivo: string): void => { host.dataset.coreFallback = motivo; host.dataset.coreRenderer = 'fallback'; };

  const marcarEstado = (): void => { host.dataset.coreMode = estado.mode; host.dataset.coreHealth = estado.health; host.dataset.coreApresentacao = estado.apresentacao ?? 'sessao'; };
  marcarEstado();

  const carregar = async (): Promise<void> => {
    if (cancelado || carregado) return;
    const motivo = motivoCapacidade(host);
    if (motivo) { marcarFallback(motivo); return; }
    webglDisponivel ??= suportaWebGL(host);
    if (!webglDisponivel) { marcarFallback('webgl-indisponivel'); return; }
    carregado = true;
    const tentativa = ++geracao;
    host.dataset.coreRenderer = 'loading';
    delete host.dataset.coreFallback;
    try {
      const modulo = await import(urlModulo()) as unknown as ModuloNucleo;
      if (cancelado || tentativa !== geracao) return;
      if (!capacidadePermitida(host)) { carregado = false; marcarFallback(motivoCapacidade(host) ?? 'ambiente-incompativel'); return; }
      controle = modulo.montarNucleoLuna(host, { ...estado, visivel });
      // O módulo confirma WebGL somente em onCreated; importar não comprova uma cena pronta.
    } catch {
      if (cancelado || tentativa !== geracao) return;
      carregado = false;
      marcarFallback('importacao-falhou');
    }
  };

  if (typeof IntersectionObserver === 'function') {
    observador = new IntersectionObserver(entries => {
      visivel = entries.some(entrada => entrada.isIntersecting);
      controle?.atualizar({ ...estado, visivel });
      if (visivel) void carregar();
    }, { rootMargin: '160px' });
    observador.observe(host);
  } else {
    prazoInicial = globalThis.setTimeout(() => { void carregar(); }, 0);
  }

  const conferirMovimento = (): void => {
    if (cancelado) return;
    if (!capacidadePermitida(host)) {
      geracao++; controle?.destruir(); controle = undefined; carregado = false; marcarFallback(motivoCapacidade(host) ?? 'ambiente-incompativel');
    } else if (visivel) void carregar();
  };
  preferencia?.addEventListener('change', conferirMovimento);
  largura?.addEventListener('change', conferirMovimento);
  const tamanho = typeof ResizeObserver === 'function' ? new ResizeObserver(conferirMovimento) : undefined;
  tamanho?.observe(host);
  const raiz = host.getRootNode();
  const repetir = (): void => {
    if (cancelado) return;
    geracao++; controle?.destruir(); controle = undefined; carregado = false; webglDisponivel = undefined;
    void carregar();
  };
  host.addEventListener('luna-core-repetir', repetir);
  const preferencias = new MutationObserver(conferirMovimento);
  if (raiz instanceof ShadowRoot) { const estrutura = raiz.querySelector('.aplicacao'); if (estrutura) preferencias.observe(estrutura, { attributes: true, attributeFilter: ['class'] }); }

  return {
    atualizar(novo): void { estado = normalizarEstadoNucleo(novo); marcarEstado(); controle?.atualizar({ ...estado, visivel }); },
    destruir(): void {
      cancelado = true; geracao++; clearTimeout(prazoInicial); observador?.disconnect(); observador = undefined;
      host.removeEventListener('luna-core-repetir', repetir);
      preferencia?.removeEventListener('change', conferirMovimento); preferencias.disconnect();
      largura?.removeEventListener('change', conferirMovimento); tamanho?.disconnect();
      controle?.destruir(); controle = undefined; host.dataset.coreRenderer = 'fallback';
    },
  };
}

export function estadoNucleo(estado: EstadoLuna, conectado: boolean, atualizado: string | null, erro: boolean): EstadoNucleoLuna {
  const mapa: Record<EstadoLuna, EstadoNucleoLuna['mode']> = {
    inativa: 'unavailable', disponivel: 'idle', conectando: 'connecting', ouvindo: 'listening',
    processando: 'processing', respondendo: 'speaking', ferramenta: 'action', erro: 'unavailable', desconectada: 'unavailable',
  };
  const mode = conectado ? mapa[estado] : 'unavailable';
  const health = !conectado || estado === 'desconectada' ? 'offline' : erro || estado === 'erro' ? 'degraded' : atualizado ? 'healthy' : 'unknown';
  return { mode, health, activityLevel: null, updatedAt: atualizado };
}
