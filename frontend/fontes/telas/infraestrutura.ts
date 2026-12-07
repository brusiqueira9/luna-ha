import type { ContextoTela, Registro } from '../tipos.js';
import { botao, el, formatarBytes, formatarNumero, instante, lista, numero, objeto, painel, status, texto, vazio } from '../dom.js';
import { segmentosHistorico } from '../graficos.js';
import { montarGraficoTelemetria, serieHistoricaSuficiente } from '../telemetria-echarts.js';
import { classificarPapelServico, classificarServico } from '../operacao-central.js';

function percentual(valor: unknown): number | null {
  const medido = numero(valor);
  return medido !== null && medido >= 0 && medido <= 100 ? medido : null;
}

function atualizado(valor: unknown): boolean {
  const momento = instante(valor);
  return momento !== null && Date.now() - momento >= -5000 && Date.now() - momento <= 120000;
}

function horario(valor: unknown): string {
  const momento = instante(valor);
  return momento === null ? 'Sem atualização recebida' : new Date(momento).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function tempoAtivo(valor: unknown): string {
  const segundos = numero(valor);
  if (segundos === null || segundos < 0) return 'Indisponível';
  const dias = Math.floor(segundos / 86400);
  const horas = Math.floor((segundos % 86400) / 3600);
  const minutos = Math.floor((segundos % 3600) / 60);
  return dias ? `${dias} d ${horas} h` : horas ? `${horas} h ${minutos} min` : `${minutos} min`;
}

function medidas(campos: readonly (readonly [string, string])[]): HTMLElement {
  const conjunto = el('dl', undefined, 'lista-medidas');
  for (const [rotulo, valor] of campos) {
    const medida = el('div', undefined, 'medida');
    medida.append(el('dt', rotulo, 'medida-rotulo'), el('dd', valor, 'medida-valor'));
    conjunto.append(medida);
  }
  return conjunto;
}

function leitura(valor: unknown, unidade = ''): string {
  return formatarNumero(valor, unidade);
}

function gauge(rotulo: string, valor: unknown, unidade: string, maximo: number, detalhe: string): HTMLElement {
  const real = numero(valor);
  const bloco = el('section', undefined, 'infra-gauge');
  bloco.dataset.estado = real === null ? 'sem-dados' : 'com-dados';
  const figura = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  figura.setAttribute('viewBox', '0 0 120 120');
  figura.setAttribute('role', 'img');
  figura.setAttribute('aria-label', `${rotulo}: ${real === null ? 'sem dados' : `${leitura(real, unidade)} de ${maximo}${unidade}`}.`);
  const trilho = document.createElementNS(figura.namespaceURI, 'circle');
  trilho.setAttribute('cx', '60'); trilho.setAttribute('cy', '60'); trilho.setAttribute('r', '47'); trilho.setAttribute('class', 'infra-gauge-trilho');
  const progresso = document.createElementNS(figura.namespaceURI, 'circle');
  progresso.setAttribute('cx', '60'); progresso.setAttribute('cy', '60'); progresso.setAttribute('r', '47'); progresso.setAttribute('class', 'infra-gauge-progresso');
  const circunferencia = 2 * Math.PI * 47;
  progresso.setAttribute('stroke-dasharray', String(circunferencia));
  progresso.setAttribute('stroke-dashoffset', String(real === null ? circunferencia : circunferencia * (1 - Math.max(0, Math.min(1, real / maximo)))));
  figura.append(trilho, progresso);
  const centro = el('div', undefined, 'infra-gauge-centro');
  centro.append(el('strong', real === null ? '—' : leitura(real, unidade)), el('span', rotulo));
  const cabecalho = el('div', undefined, 'infra-gauge-cabecalho');
  cabecalho.append(el('span', detalhe, 'nota'), status(real === null ? 'Sem dados' : 'Atual', real === null ? 'alerta' : 'ok'));
  bloco.append(cabecalho, el('div', undefined, 'infra-gauge-visual'));
  bloco.lastElementChild?.append(figura, centro);
  return bloco;
}

function sparkline(amostras: Registro[], campo: 'cpu_pct' | 'ram_pct' | 'temp_cpu_c', titulo: string, unidade: string, maximo: number): HTMLElement {
  const figura = el('figure', undefined, 'infra-sparkline');
  const pontos = segmentosHistorico(amostras, campo).flat();
  figura.append(el('figcaption', titulo));
  if (!pontos.length) { figura.append(el('p', 'Sem amostras reais para este período.', 'nota')); return figura; }
  const inicio = pontos[0]?.tempo ?? 0;
  const fim = pontos.at(-1)?.tempo ?? inicio;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 460 112'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${titulo}, ${pontos.length} amostras reais, de ${horario(inicio)} a ${horario(fim)}.`);
  for (const fracao of [0, .5, 1]) {
    const linha = document.createElementNS(svg.namespaceURI, 'path');
    linha.setAttribute('d', `M26 ${94 - fracao * 70}H454`); linha.setAttribute('class', 'infra-sparkline-grade'); svg.append(linha);
  }
  for (const segmento of segmentosHistorico(amostras, campo)) {
    const linha = document.createElementNS(svg.namespaceURI, segmento.length === 1 ? 'circle' : 'polyline');
    const coordenadas = segmento.map(ponto => [26 + (ponto.tempo - inicio) / Math.max(1, fim - inicio) * 428, 94 - Math.max(0, Math.min(maximo, ponto.valor)) / maximo * 70]);
    if (segmento.length === 1) { linha.setAttribute('cx', String(coordenadas[0]?.[0])); linha.setAttribute('cy', String(coordenadas[0]?.[1])); linha.setAttribute('r', '3'); }
    else linha.setAttribute('points', coordenadas.map(ponto => ponto.join(',')).join(' '));
    linha.setAttribute('class', 'infra-sparkline-linha'); svg.append(linha);
  }
  figura.append(svg, el('p', `Última leitura: ${leitura(pontos.at(-1)?.valor, unidade)} · ${pontos.length} amostras`, 'nota'));
  return figura;
}

function energia(ctx: ContextoTela, acao: string): Promise<void> {
  return ctx.acao(acao, { alvo: ctx.hostSelecionado }).then(() => undefined).catch(() => {
    ctx.avisar('Não foi possível confirmar a solicitação de energia. Consulte o estado antes de tentar novamente.', true);
  });
}

function controleEnergia(ctx: ContextoTela, atual: boolean): HTMLElement {
  const alvo = ctx.hostSelecionado;
  const nome = alvo === 'homelab' ? 'HomeLab' : 'PC Principal';
  const estado = objeto(ctx.dados?.energia[alvo]);
  const simulado = estado.simulacao_disponivel === true;
  const habilitado = estado.habilitada === true;
  const bloco = painel('Energia', `Operações protegidas de ${nome}`);
  bloco.classList.add('infra-zona-perigo');
  const acoes = el('div', undefined, 'barra-acoes');
  const solicitar = botao(simulado ? 'Testar confirmação' : `Desligar ${nome}`, () => energia(ctx, 'energia_preparar'), 'perigo');
  solicitar.disabled = !atual || estado.disponivel !== true || (!habilitado && !simulado) || !['ocioso', 'simulacao'].includes(texto(estado.estado, ''));
  const cancelar = botao('Cancelar desligamento', () => energia(ctx, 'energia_cancelar'), 'secundario');
  cancelar.disabled = !atual || estado.cancelavel !== true;
  acoes.append(solicitar, cancelar);
  if (simulado) bloco.append(status('Modo simulado', 'alerta'), el('p', 'O controlador aceita testar a confirmação. Nenhum desligamento é agendado nesse modo.', 'nota'));
  else if (!habilitado) bloco.append(status('Não autorizado pelo serviço', 'neutro'), el('p', 'A disponibilidade deste controle é definida pelo backend.', 'nota'));
  else if (estado.estado === 'agendado') bloco.append(status('Desligamento agendado', 'alerta'), el('p', `Horário informado: ${horario(estado.agendado_em)}.`, 'nota'));
  else bloco.append(status(texto(estado.estado, 'Estado indisponível') === 'ocioso' ? 'Sem agendamento' : texto(estado.estado), 'neutro'));
  if (alvo === 'homelab' && habilitado) bloco.append(el('p', 'Desligar o HomeLab interrompe a Luna, o Home Assistant e os serviços hospedados. A confirmação identifica o destino antes da execução.', 'nota'));
  bloco.append(acoes);
  return bloco;
}

function rede(host: Registro, pc: boolean): { rx: string; tx: string; interface: string } {
  if (pc) return { rx: leitura(host.rede_recepcao_kbs, ' KB/s'), tx: leitura(host.rede_envio_kbs, ' KB/s'), interface: 'Ethernet' };
  const item = lista(host.rede)[0];
  return { rx: formatarBytes(item?.rx_bps, true), tx: formatarBytes(item?.tx_bps, true), interface: texto(item?.interface, 'Sem interface') };
}

function armazenamento(host: Registro, pc: boolean): { uso: number | null; detalhe: string } {
  if (pc) return { uso: percentual(host.disco_pct), detalhe: `Temperatura ${leitura(host.temp_disco_c, ' °C')}` };
  const disco = lista(host.discos)[0];
  return { uso: percentual(disco?.uso_pct), detalhe: `${formatarBytes(disco?.usado_bytes)} de ${formatarBytes(disco?.total_bytes)}` };
}

function sensoresPc(pc: Registro): HTMLElement {
  const detalhes = el('details');
  detalhes.append(el('summary', 'Origem e atualização dos sensores'));
  const sensores = objeto(pc.sensores);
  const registros = Object.values(sensores).map(objeto).slice(0, 13);
  if (!registros.length) detalhes.append(el('p', 'Nenhum sensor recebido nesta consulta.', 'nota'));
  for (const sensor of registros) {
    const linha = el('div', undefined, 'linha-dado');
    linha.append(el('strong', texto(sensor.entidade)), el('p', `${texto(sensor.estado)} · ${horario(sensor.atualizado_em)}`, 'nota'));
    detalhes.append(linha);
  }
  return detalhes;
}

function seletorHost(ctx: ContextoTela): HTMLElement {
  const seletor = el('div', undefined, 'infra-seletor');
  seletor.setAttribute('role', 'group'); seletor.setAttribute('aria-label', 'Computador monitorado');
  for (const [alvo, rotulo] of [['homelab', 'HomeLab Ubuntu'], ['pc_principal', 'PC Principal Windows']] as const) {
    const controle = botao(rotulo, () => ctx.selecionarHost(alvo), 'secundario');
    controle.setAttribute('aria-pressed', String(ctx.hostSelecionado === alvo));
    if (ctx.hostSelecionado === alvo) controle.classList.add('selecionado');
    seletor.append(controle);
  }
  return seletor;
}

function historicoPainel(ctx: ContextoTela, pc: boolean): HTMLElement {
  const painelHistorico = painel(pc ? 'Histórico do PC' : 'Histórico do HomeLab', pc ? 'A integração Windows fornece snapshots instantâneos.' : 'Amostras reais; lacunas permanecem visíveis.');
  painelHistorico.classList.add('infra-historico');
  if (pc) {
    painelHistorico.append(el('div', undefined, 'infra-empty-history'), el('p', 'Histórico não exposto pelo contrato atual do PC Principal.', 'nota'));
    return painelHistorico;
  }
  const campo = el('label', undefined, 'campo');
  campo.append(el('span', 'Janela de coleta', 'campo-rotulo'));
  const periodo = el('select');
  for (const [valor, rotulo] of [[1, 'Última hora'], [6, 'Últimas 6 horas'], [24, 'Últimas 24 horas'], [168, 'Últimos 7 dias']] as const) {
    const opcao = el('option', rotulo); opcao.value = String(valor); opcao.selected = ctx.periodo === valor; periodo.append(opcao);
  }
  periodo.addEventListener('change', () => { void ctx.selecionarPeriodo(Number(periodo.value)).catch(() => ctx.avisar('Não foi possível consultar esse período.', true)); });
  campo.append(periodo); painelHistorico.append(campo);
  if (!ctx.historico.length) { painelHistorico.append(vazio('Sem amostras no período', 'Escolha outra janela ou aguarde novas coletas.')); return painelHistorico; }
  const graficos = el('div', undefined, 'infra-historico-grid');
  graficos.append(sparkline(ctx.historico, 'cpu_pct', 'CPU · tendência', '%', 100), sparkline(ctx.historico, 'ram_pct', 'RAM · pressão', '%', 100), sparkline(ctx.historico, 'temp_cpu_c', 'Temperatura', ' °C', 100));
  painelHistorico.append(graficos);
  if (serieHistoricaSuficiente(ctx.historico)) {
    const avancado = el('figure', undefined, 'grafico grafico-avancado');
    avancado.append(el('figcaption', 'Telemetria combinada · CPU e memória'));
    const hostGrafico = el('div', undefined, 'grafico-echarts-host');
    const fallback = el('p', 'Carregando telemetria avançada…', 'nota');
    hostGrafico.setAttribute('role', 'img'); hostGrafico.setAttribute('aria-label', 'Telemetria combinada de CPU e memória.');
    avancado.append(hostGrafico, fallback); painelHistorico.append(avancado); montarGraficoTelemetria(hostGrafico, ctx.historico, fallback);
  }
  return painelHistorico;
}

export function desenharInfraestrutura(ctx: ContextoTela): HTMLElement {
  const raiz = el('div', undefined, 'tela-infraestrutura infra-cinema pagina-operacional');
  raiz.dataset.infrastructureScene = 'telemetry';
  raiz.append(seletorHost(ctx));
  if (!ctx.dados) { raiz.append(vazio('Aguardando telemetria', 'Os dados dos computadores aparecerão após a conexão com o Home Assistant.')); return raiz; }
  const computador = objeto(ctx.dados.computadores[ctx.hostSelecionado]);
  const pc = ctx.hostSelecionado === 'pc_principal';
  const original = pc ? objeto(computador.medidas) : objeto(ctx.dados.host);
  const momento = computador.coletado_em ?? (!pc ? ctx.dados.coletado_em : undefined);
  const atual = ctx.conectada === true && ctx.dados.disponivel === true && atualizado(momento);
  const dados = atual ? original : {};
  const gpu = objeto(dados.gpu);
  const disponibilidade = atual && computador.estado === 'online' ? 'Online' : atual && computador.estado === 'offline' ? 'Offline' : 'Indisponível';
  const nome = pc ? 'PC Principal' : 'Servidor HomeLab';
  const faixa = el('header', undefined, 'infra-cabecalho');
  faixa.append(el('div', undefined, 'infra-titulo'));
  faixa.firstElementChild?.append(el('span', pc ? 'WINDOWS · WORKSTATION' : 'UBUNTU · CORE SERVICES', 'command-kicker'), el('h2', nome), el('p', pc ? 'Telemetria do computador principal.' : 'Serviços e sensores do núcleo da casa.', 'nota'));
  const meta = el('div', undefined, 'infra-meta');
  meta.append(status(disponibilidade, disponibilidade === 'Online' ? 'ok' : 'alerta'), el('time', horario(momento), 'nota'));
  faixa.append(meta); raiz.append(faixa);
  if (!atual) {
    const aviso = el('div', undefined, 'infra-aviso');
    aviso.append(el('p', 'A leitura não está atual. Os instrumentos abaixo não substituem dados ausentes.', 'nota'));
    raiz.append(aviso);
  }
  const palco = el('section', undefined, 'infra-stage');
  const instrumentos = el('div', undefined, 'infra-instrumentos-principais');
  instrumentos.append(gauge('CPU', percentual(dados.cpu_pct), '%', 100, 'UTILIZAÇÃO'));
  instrumentos.append(gauge('RAM', percentual(dados.ram_pct), '%', 100, 'PRESSÃO'));
  instrumentos.append(gauge('GPU', percentual(pc ? dados.gpu_pct : gpu.uso_pct), '%', 100, 'ATIVIDADE'));
  instrumentos.append(gauge('TEMP', pc ? dados.temp_gpu_c ?? dados.temp_cpu_c : gpu.temp_c ?? dados.temp_cpu_c, ' °C', 100, 'SENSOR TÉRMICO'));
  const contexto = el('div', undefined, 'infra-contexto');
  const net = rede(dados, pc); const disco = armazenamento(dados, pc);
  contexto.append(painel('REDE', `${net.interface} · leitura instantânea`), painel('ARMAZENAMENTO', 'Uso reportado pelo coletor'));
  const redePainel = contexto.children.item(0); if (redePainel) redePainel.append(medidas([['Recepção', net.rx], ['Envio', net.tx]]));
  const discoPainel = contexto.children.item(1); if (discoPainel) discoPainel.append(gauge('DISCO', disco.uso, '%', 100, disco.detalhe));
  palco.append(instrumentos, contexto); raiz.append(palco);
  contexto.classList.add('infra-recursos');
  const analitica = el('section', undefined, 'infra-analitica');
  analitica.append(historicoPainel(ctx, pc));
  const saude = painel('SAÚDE DO HOST', 'Estados observados nesta coleta'); saude.classList.add('infra-saude');
  saude.append(medidas([
    ['Disponibilidade', disponibilidade],
    ['Atualização', atual ? 'Dentro da janela' : 'Fora da janela'],
    ['Tempo ativo', pc ? 'Sem dado no contrato' : tempoAtivo(dados.uptime_s)],
    ['Sensores', computador.atualizacao === 'parcial' ? 'Parciais' : atual ? 'Com leitura' : 'Sem leitura'],
  ]));
  if (pc) saude.append(sensoresPc(computador));
  else saude.append(botao('Ver serviços e Docker', () => ctx.navegar('servicos'), 'sutil'));
  analitica.append(saude); raiz.append(analitica);
  if (!pc) {
    const servicos = painel('SERVIÇOS OBSERVADOS', 'Inventário recebido do HomeLab');
    servicos.classList.add('infra-servicos-observados');
    const containers = lista(original.containers).sort((a, b) => classificarPapelServico(a).ordem - classificarPapelServico(b).ordem).slice(0, 6);
    if (!containers.length) servicos.append(el('p', 'Nenhum serviço recebido nesta atualização.', 'nota'));
    for (const item of containers) {
      const linha = el('div', undefined, 'infra-servico');
      const observado = classificarServico(item, atual && ctx.dados.disponivel === true), papel = classificarPapelServico(item);
      linha.title = `${papel.rotulo} · ${observado.detalhe}`;
      linha.append(el('strong', texto(item.nome)), status(observado.rotulo, observado.tom));
      servicos.append(linha);
    }
    raiz.append(servicos);
  }
  raiz.append(controleEnergia(ctx, atual));
  return raiz;
}
