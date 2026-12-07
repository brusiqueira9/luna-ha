import type { ContextoTela, Registro, SnapshotLuna } from './tipos.js';
import { instante, lista, numero, objeto, texto } from './dom.js';

export type TomOperacional = 'ok' | 'alerta' | 'erro' | 'neutro';
export type CategoriaServico = 'essencial' | 'producao' | 'infraestrutura' | 'reserva' | 'legado' | 'nao-classificado';
export interface PapelServico { categoria: CategoriaServico; rotulo: string; ordem: number; detalhe: string; }
const PAPEIS_SERVICOS: readonly (PapelServico & { nomes: readonly string[] })[] = [
  { categoria: 'essencial', rotulo: 'Essenciais da Luna', ordem: 0,
    detalhe: 'Componentes da arquitetura atual da Luna. O papel não comprova disponibilidade.',
    nomes: ['homeassistant', 'linux-voice-assistant', 'aurora-ponte-voz.service', 'luna-host.service', 'luna-audio.service', 'assistente'] },
  { categoria: 'producao', rotulo: 'Aplicações em produção', ordem: 1,
    detalhe: 'Aplicações operacionais preservadas; execução e saúde são informadas separadamente.',
    nomes: ['n8n', 'jellyfin', 'luna-filmes.service', 'jarvis-controller-staging'] },
  { categoria: 'infraestrutura', rotulo: 'Infraestrutura', ordem: 2,
    detalhe: 'Acesso, administração e suporte operacional do HomeLab.',
    nomes: ['portainer', 'ssh.service', 'docker.service', 'tailscaled.service', 'jbl-keepalive.timer', 'jbl-keepalive.service', 'aurora-satelite-fix-permissions-1'] },
  { categoria: 'reserva', rotulo: 'Serviços em reserva', ordem: 3,
    detalhe: 'Whisper e Piper são preservados como reserva; não são a voz da Luna, que utiliza Assistente.',
    nomes: ['whisper', 'piper'] },
  { categoria: 'legado', rotulo: 'Legado em descontinuação', ordem: 4,
    detalhe: 'Componente fora da arquitetura autorizada da assistente. Seu estado abaixo é o observado, não uma confirmação de remoção.',
    nomes: ['jarvis-voz', 'jarvis-voz-rafael', 'jarvis-voz-latencia', 'jarvis-stt-teste', 'jarvis-cerebro-local', 'kokoro-aurora', 'wyoming-aurora', 'kokoro', 'local_engine', 'worker',
      'jarvis-avaliacao-voxcpm-cpu', 'jarvis-avaliacao-conversao-cpu', 'jarvis-avaliacao-conversao-cpu-02', 'jarvis-avaliacao-conversao-cpu-03',
      'jarvis-avaliacao-conversao-cpu-04', 'jarvis-avaliacao-conversao-cpu-05', 'jarvis-avaliacao-conversao-cpu-06'] },
];
const PAPEL_NAO_CLASSIFICADO: PapelServico = { categoria: 'nao-classificado', rotulo: 'Sem classificação operacional', ordem: 5,
  detalhe: 'O coletor informou este componente; seu papel não foi classificado. Não inferir desuso pelo nome.' };

/** Política do proprietário; não descobre serviços nem altera os estados recebidos. */
export function classificarPapelServico(item: Registro): PapelServico {
  const identificadores = [texto(item.nome, ''), texto(item.id, '')].map(nome => nome.replace(/^\//, '').toLowerCase());
  const papel = PAPEIS_SERVICOS.find(grupo => grupo.nomes.some(nome => identificadores.includes(nome)));
  return papel ? { categoria: papel.categoria, rotulo: papel.rotulo, ordem: papel.ordem, detalhe: papel.detalhe } : { ...PAPEL_NAO_CLASSIFICADO };
}

export function agruparServicosPorPapel(itens: Registro[]): (PapelServico & { itens: Registro[] })[] {
  const grupos = new Map<CategoriaServico, PapelServico & { itens: Registro[] }>();
  for (const item of itens) {
    const papel = classificarPapelServico(item);
    const grupo = grupos.get(papel.categoria) ?? { ...papel, itens: [] };
    grupo.itens.push(item); grupos.set(papel.categoria, grupo);
  }
  return [...grupos.values()].sort((a, b) => a.ordem - b.ordem);
}
export interface ColetaOperacional {
  estado: 'atual' | 'antiga' | 'ausente' | 'futura' | 'falha';
  rotulo: string; detalhe: string; tom: TomOperacional;
  instante: number | null; idadeMs: number | null; confiavel: boolean;
}
export interface ServidorOperacional {
  nome: string; sistema: string; estado: 'online' | 'antigo' | 'indisponivel' | 'sem-dados';
  rotulo: string; tom: TomOperacional; instante: number | null;
  medidas: Registro; dados: Registro; coleta: ColetaOperacional;
}
export interface GrupoEventoOperacional {
  chave: string; titulo: string; categoria: string; origem: string; tom: TomOperacional;
  primeiro: number | null; ultimo: number | null; registros: Registro[];
  quantidade: number; detalhe: string; recente: boolean;
}

const PRAZO_COLETA = 120_000;
const PRAZO_CENTRAL = 15_000;
const JANELA_REPETICAO = 60_000;
const CAMPOS_MEDIDAS = ['cpu_pct', 'ram_pct', 'gpu_pct', 'temp_cpu_c', 'temp_gpu_c', 'temp_disco_c',
  'ram_usada_bytes', 'ram_total_bytes', 'ram_usada_gb', 'ram_total_gb', 'ram_disponivel_gb',
  'vram_usada_mb', 'vram_total_mb', 'disco_pct', 'rede_envio_kbs', 'rede_recepcao_kbs'] as const;

function instantePositivo(valor: unknown): number | null {
  const data = instante(valor);
  return data !== null && data > 0 ? data : null;
}

export function formatarIdade(idadeMs: number | null): string {
  if (idadeMs === null || !Number.isFinite(idadeMs) || idadeMs < 0) return 'Sem referência';
  const segundos = Math.floor(idadeMs / 1000);
  if (segundos < 1) return 'Agora';
  if (segundos < 60) return `Há ${segundos} s`;
  if (segundos < 3600) return `Há ${Math.floor(segundos / 60)} min`;
  if (segundos < 86400) return `Há ${Math.floor(segundos / 3600)} h`;
  return `Há ${Math.floor(segundos / 86400)} d`;
}

/** Atualidade da fonte, não disponibilidade de Assistente, microfone ou todos os serviços. */
export function classificarColeta(momento: unknown, disponivel: boolean, agora = Date.now()): ColetaOperacional {
  const data = instantePositivo(momento);
  const idadeMs = data === null ? null : agora - data;
  if (data === null) return { estado: 'ausente', rotulo: 'Sem coleta', detalhe: 'Nenhum instante de coleta válido foi recebido.', tom: 'neutro', instante: null, idadeMs, confiavel: false };
  if (data > agora + 5000) return { estado: 'futura', rotulo: 'Relógio divergente', detalhe: 'O horário da fonte está no futuro; atualidade não confirmada.', tom: 'alerta', instante: data, idadeMs, confiavel: false };
  if (!disponivel) return { estado: 'falha', rotulo: 'Atualização indisponível', detalhe: 'A consulta falhou ou a fonte está indisponível. A última leitura foi preservada.', tom: 'alerta', instante: data, idadeMs, confiavel: false };
  if (idadeMs !== null && idadeMs > PRAZO_COLETA) return { estado: 'antiga', rotulo: 'Dados antigos', detalhe: 'A última coleta ultrapassou o prazo de 120 segundos.', tom: 'alerta', instante: data, idadeMs, confiavel: false };
  return { estado: 'atual', rotulo: 'Coleta atual', detalhe: 'Telemetria recebida dentro do prazo de 120 segundos.', tom: 'ok', instante: data, idadeMs: Math.max(0, idadeMs ?? 0), confiavel: true };
}

export function classificarServico(item: Registro, fresco: boolean, tipo: 'container' | 'servico' = 'container'): {
  rotulo: string; tom: TomOperacional; detalhe: string; ativo: boolean; falhaConfirmada: boolean;
} {
  if (!fresco) return { rotulo: 'Sem leitura atual', tom: 'neutro', detalhe: 'O último estado não comprova disponibilidade agora.', ativo: false, falhaConfirmada: false };
  const estado = texto(item.estado, ''), saude = texto(item.saude, ''), subestado = texto(item.subestado, '');
  if (estado === 'failed' || estado === 'dead') return { rotulo: 'Falha observada', tom: 'erro', detalhe: `Estado informado pela fonte: ${estado}.`, ativo: false, falhaConfirmada: true };
  if (tipo === 'servico') {
    if (estado === 'active' && subestado === 'waiting') return { rotulo: 'Aguardando horário', tom: 'ok', detalhe: 'Unidade ativa em espera; não representa uma execução contínua.', ativo: true, falhaConfirmada: false };
    if (estado === 'active' && subestado === 'exited') return { rotulo: 'Execução encerrada', tom: 'neutro', detalhe: 'A unidade permanece ativa após a execução; resultado detalhado não é fornecido.', ativo: false, falhaConfirmada: false };
    if (estado === 'active') return { rotulo: 'Serviço ativo', tom: 'ok', detalhe: 'Estado systemd ativo; não comprova captura ou reprodução de áudio.', ativo: true, falhaConfirmada: false };
    if (estado === 'inactive') return { rotulo: 'Inativo', tom: 'neutro', detalhe: 'Unidade sem execução ativa; inatividade não comprova falha.', ativo: false, falhaConfirmada: false };
    if (estado === 'activating' || estado === 'deactivating') return { rotulo: estado === 'activating' ? 'Iniciando' : 'Encerrando', tom: 'alerta', detalhe: 'Transição informada pelo systemd.', ativo: false, falhaConfirmada: false };
  }
  if (estado === 'exited') return { rotulo: 'Encerrado', tom: 'neutro', detalhe: 'Código de saída e papel do container não são fornecidos; encerrado não equivale a falha.', ativo: false, falhaConfirmada: false };
  if (estado === 'running') {
    if (saude === 'unhealthy') return { rotulo: 'Healthcheck falhou', tom: 'erro', detalhe: 'Container em execução, com falha no teste de saúde configurado.', ativo: true, falhaConfirmada: true };
    if (saude === 'healthy') return { rotulo: 'Saudável', tom: 'ok', detalhe: 'Container em execução e healthcheck aprovado.', ativo: true, falhaConfirmada: false };
    if (saude === 'starting') return { rotulo: 'Verificando saúde', tom: 'alerta', detalhe: 'Container em execução; healthcheck ainda iniciando.', ativo: true, falhaConfirmada: false };
    return { rotulo: 'Em execução', tom: 'ok', detalhe: 'Processo em execução; healthcheck não informado.', ativo: true, falhaConfirmada: false };
  }
  if (estado === 'restarting') return { rotulo: 'Reiniciando', tom: 'alerta', detalhe: 'Reinício informado pela fonte; não é confirmação de recuperação.', ativo: false, falhaConfirmada: false };
  if (estado === 'paused' || estado === 'created' || estado === 'removing') return { rotulo: { paused: 'Pausado', created: 'Criado', removing: 'Removendo' }[estado] ?? estado, tom: 'neutro', detalhe: 'Estado informado pelo Docker.', ativo: false, falhaConfirmada: false };
  return { rotulo: 'Estado desconhecido', tom: 'neutro', detalhe: 'A fonte não forneceu um estado reconhecido.', ativo: false, falhaConfirmada: false };
}

function medidaValida(valor: unknown, campo: string): number | null {
  const dado = numero(valor);
  if (dado === null || (campo.endsWith('_pct') && (dado < 0 || dado > 100))) return null;
  if (!campo.startsWith('temp_') && dado < 0) return null;
  return dado;
}

export function resumirHost(dados: SnapshotLuna | null, alvo: 'homelab' | 'pc_principal', agora = Date.now()): ServidorOperacional {
  const computador = objeto(dados?.computadores[alvo]);
  const bruto = alvo === 'homelab' ? objeto(dados?.host) : objeto(computador.medidas);
  const momento = alvo === 'homelab' ? bruto.coletado_em ?? dados?.coletado_em : computador.coletado_em;
  const coleta = classificarColeta(momento, dados?.disponivel === true, agora);
  const sensores = objeto(computador.sensores), temSensores = Object.keys(sensores).length > 0;
  const online = coleta.confiavel && (alvo === 'homelab' || computador.estado === 'online');
  const medidas: Registro = {};
  for (const campo of CAMPOS_MEDIDAS) {
    const sensor = objeto(sensores[campo]);
    const sensorAtual = !temSensores || (sensor.estado === 'atual' && classificarColeta(sensor.atualizado_em, true, agora).confiavel);
    medidas[campo] = online && sensorAtual ? medidaValida(bruto[campo], campo) : null;
  }
  if (alvo === 'homelab') medidas.rede = online ? lista(bruto.rede).map(item => ({
    interface: texto(item.interface, '') || null,
    rx_bps: medidaValida(item.rx_bps, 'rx_bps'), tx_bps: medidaValida(item.tx_bps, 'tx_bps'),
  })) : [];
  const estado = online ? 'online' : coleta.estado === 'antiga' ? 'antigo' : coleta.estado === 'ausente' ? 'sem-dados' : 'indisponivel';
  const camposPrincipais = alvo === 'homelab' ? ['cpu_pct', 'ram_pct'] : ['cpu_pct', 'ram_pct', 'gpu_pct'];
  const parcial = online && (computador.atualizacao === 'parcial' || camposPrincipais.some(campo => medidas[campo] === null));
  return { nome: alvo === 'homelab' ? 'Servidor HomeLab' : 'PC Principal', sistema: alvo === 'homelab' ? 'Ubuntu' : 'Windows',
    estado, rotulo: online ? parcial ? 'Online · leitura parcial' : 'Online' : estado === 'antigo' ? 'Dados antigos' : estado === 'sem-dados' ? 'Sem dados' : 'Sem confirmação atual',
    tom: online ? parcial ? 'alerta' : 'ok' : estado === 'sem-dados' ? 'neutro' : 'alerta',
    instante: coleta.instante, medidas, dados: bruto, coleta };
}

export function derivarOperacao(ctx: ContextoTela & { conectada?: boolean; centralRecebidaEm?: number }, agora = Date.now()): {
  estado: 'atual' | 'atencao' | 'sem-dados' | 'desconectado'; rotulo: string; detalhe: string; tom: TomOperacional;
  coleta: ColetaOperacional; servidores: Record<'homelab' | 'pc_principal', ServidorOperacional>;
  falhasConfirmadas: number; centralAtual: boolean;
} {
  const fonte = ctx.conectada === true || !ctx.dados ? ctx.dados : { ...ctx.dados, disponivel: false };
  const coleta = classificarColeta(fonte?.coletado_em, fonte?.disponivel === true, agora);
  const servidores = { homelab: resumirHost(fonte, 'homelab', agora), pc_principal: resumirHost(fonte, 'pc_principal', agora) };
  const centralAtual = ctx.central !== null && typeof ctx.centralRecebidaEm === 'number' &&
    ctx.centralRecebidaEm > 0 && agora >= ctx.centralRecebidaEm && agora - ctx.centralRecebidaEm <= PRAZO_CENTRAL;
  const host = objeto(ctx.dados?.host);
  const falhasConfirmadas = lista(host.containers).filter(item => classificarServico(item, coleta.confiavel).falhaConfirmada).length +
    lista(host.servicos).filter(item => classificarServico(item, coleta.confiavel, 'servico').falhaConfirmada).length;
  if (ctx.conectada !== true) return { estado: 'desconectado', rotulo: 'Sessão desconectada', detalhe: 'Sem transporte administrativo confirmado neste navegador.', tom: 'alerta', coleta, servidores, falhasConfirmadas, centralAtual: false };
  if (coleta.estado === 'ausente') return { estado: 'sem-dados', rotulo: 'Aguardando telemetria', detalhe: 'Home Assistant conectado; nenhuma coleta válida do HomeLab foi recebida.', tom: 'neutro', coleta, servidores, falhasConfirmadas, centralAtual };
  if (!coleta.confiavel) return { estado: 'atencao', rotulo: coleta.rotulo, detalhe: coleta.detalhe, tom: 'alerta', coleta, servidores, falhasConfirmadas, centralAtual };
  if (falhasConfirmadas > 0) return { estado: 'atencao', rotulo: 'Atenção operacional', detalhe: `${falhasConfirmadas} falha${falhasConfirmadas > 1 ? 's' : ''} observada${falhasConfirmadas > 1 ? 's' : ''} na última coleta.`, tom: 'alerta', coleta, servidores, falhasConfirmadas, centralAtual };
  if (!centralAtual) return { estado: 'atencao', rotulo: 'Leitura parcial', detalhe: 'Coleta do HomeLab atual; central do Home Assistant sem confirmação recente.', tom: 'alerta', coleta, servidores, falhasConfirmadas, centralAtual };
  const semConfirmacao = Object.values(servidores).filter(servidor => servidor.estado !== 'online').map(servidor => servidor.nome);
  if (semConfirmacao.length) return { estado: 'atencao', rotulo: 'Leitura parcial', detalhe: `${semConfirmacao.join(' e ')} sem confirmação atual. Ausência de telemetria não comprova desligamento.`, tom: 'alerta', coleta, servidores, falhasConfirmadas, centralAtual };
  return { estado: 'atual', rotulo: 'Telemetria atual', detalhe: 'Coleta do HomeLab e central recebidas. Isso não comprova microfone ativo nem disponibilidade do Assistente.', tom: 'ok', coleta, servidores, falhasConfirmadas, centralAtual };
}

const TITULOS_EVENTOS: Readonly<Record<string, string>> = {
  wake_detectada: 'Ativação de voz detectada', captura_iniciada: 'Entrada de áudio sinalizada', captura_encerrada: 'Captura encerrada',
  audio_recebido: 'Áudio recebido', reproducao_iniciada: 'Reprodução iniciada', reproducao_encerrada: 'Reprodução encerrada',
  erro_captura: 'Falha na captura', erro_reproducao: 'Falha na reprodução', reconectando: 'Reconexão sinalizada', ociosa: 'Estado ocioso sinalizado',
  erro_assistente: 'Erro do Assistente recebido', erro_transporte: 'Falha no transporte', erro_ferramenta: 'Falha em ferramenta',
  processando: 'Processamento sinalizado', ferramenta_iniciada: 'Ferramenta iniciada', ferramenta_concluida: 'Ferramenta encerrada',
};

function descreverEvento(registro: Registro): { titulo: string; categoria: string; origem: string; detalhe: string; tom: TomOperacional; assinatura: string } {
  const tipo = texto(registro.tipo, ''), acao = texto(registro.acao, ''), codigo = texto(registro.codigo, '');
  const categoria = codigo ? 'Incidente' : acao ? 'Operação' : tipo === 'automacao' ? 'Automação' : TITULOS_EVENTOS[tipo] ? 'Voz · evento recebido' : 'Sistema';
  const origemBruta = texto(registro.origem, '');
  const origem = origemBruta === 'satelite' ? 'Ponte Ubuntu · satélite' : origemBruta === 'assistente' ? 'Assistente · servidor' : origemBruta || (codigo || acao ? 'Luna Host' : tipo === 'automacao' ? 'Home Assistant' : 'Origem não informada');
  const tecnico = acao || codigo || tipo;
  const titulo = texto(registro.titulo ?? registro.nome, '') || TITULOS_EVENTOS[tipo] || (tecnico ? tecnico.replaceAll('_', ' ').replace(/^./, letra => letra.toLocaleUpperCase('pt-BR')) : 'Registro operacional');
  const detalhe = texto(registro.detalhe ?? registro.resultado, '') || (TITULOS_EVENTOS[tipo] ? 'Evento recebido do servidor; não identifica a sessão deste navegador.' : 'Registro original disponível nos detalhes.');
  const severidade = texto(registro.severidade, '');
  const tom: TomOperacional = tipo.startsWith('erro_') || ['erro', 'critico'].includes(severidade) ? 'erro' : severidade === 'aviso' ? 'alerta' : 'neutro';
  return { titulo, categoria, origem, detalhe, tom, assinatura: JSON.stringify([categoria, tecnico, origemBruta, titulo, detalhe, tom]) };
}

/** Agrega apresentação, sem deduplicar nem alterar o histórico original. Não há ID de sessão no contrato. */
export function agruparEventosOperacionais(registros: readonly Registro[], agora = Date.now()): GrupoEventoOperacional[] {
  const ordenados = registros.map((registro, indice) => ({ registro, indice,
    tempo: instantePositivo(registro.instante ?? registro.quando ?? registro.ultima_execucao) }))
    .sort((a, b) => (a.tempo ?? -Infinity) - (b.tempo ?? -Infinity) || a.indice - b.indice);
  const grupos: (GrupoEventoOperacional & { assinatura: string })[] = [];
  for (const { registro, indice, tempo } of ordenados) {
    const descricao = descreverEvento(registro), anterior = grupos.at(-1);
    const recente = tempo !== null && tempo <= agora && agora - tempo <= PRAZO_COLETA;
    if (tempo !== null && anterior !== undefined && anterior.ultimo !== null &&
        anterior.assinatura === descricao.assinatura && tempo - anterior.ultimo <= JANELA_REPETICAO &&
        anterior.primeiro !== null && tempo - anterior.primeiro <= JANELA_REPETICAO) {
      anterior.registros.push(registro); anterior.quantidade++; anterior.ultimo = tempo; anterior.recente = recente;
    } else {
      const identificador = texto(registro.id, '') || `${texto(registro.sequencia, String(indice))}:${tempo ?? 'sem-data'}`;
      grupos.push({ chave: `${descricao.categoria}:${descricao.origem}:${identificador}`, ...descricao,
        primeiro: tempo, ultimo: tempo, registros: [registro], quantidade: 1, recente });
    }
  }
  return grupos.reverse().map(grupo => ({ chave: grupo.chave, titulo: grupo.titulo, categoria: grupo.categoria,
    origem: grupo.origem, tom: grupo.tom, primeiro: grupo.primeiro, ultimo: grupo.ultimo,
    registros: grupo.registros, quantidade: grupo.quantidade, detalhe: grupo.detalhe, recente: grupo.recente }));
}
