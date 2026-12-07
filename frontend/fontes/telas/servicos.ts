import type { ContextoTela, Registro } from '../tipos.js';
import { botao, el, formatarBytes, formatarNumero, icone, instante, lista, numero, objeto, painel, status, texto, vazio } from '../dom.js';
import { agruparServicosPorPapel, classificarPapelServico, classificarServico, derivarOperacao } from '../operacao-central.js';

function nomes(valor: unknown): string[] {
  return Array.isArray(valor) ? valor.filter((item: unknown): item is string => typeof item === 'string') : [];
}

function atualizacao(ctx: ContextoTela): { atual: boolean; descricao: string } {
  const momento = instante(ctx.dados?.coletado_em ?? ctx.dados?.host.coletado_em);
  const atual = ctx.conectada === true && ctx.dados?.disponivel === true && momento !== null && Date.now() - momento >= -5000 && Date.now() - momento <= 120000;
  return { atual, descricao: momento === null ? 'Sem atualização recebida' : new Date(momento).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) };
}

function acoesAdministrativas(ctx: ContextoTela, tipo: 'container' | 'servico', alvo: string, estado: string, atual: boolean): HTMLElement {
  const acoes = el('div', undefined, 'barra-acoes');
  const permitidos = nomes(ctx.dados?.permissoes[tipo === 'container' ? 'containers' : 'servicos']);
  if (!permitidos.includes(alvo)) { acoes.append(el('span', 'Somente consulta', 'nota')); return acoes; }
  const emExecucao = estado === 'running' || estado === 'active';
  for (const [operacao, rotulo] of [['iniciar', 'Iniciar'], ['parar', 'Parar'], ['reiniciar', 'Reiniciar']] as const) {
    const controle = botao(rotulo, async () => {
      try { await ctx.acao('administracao_preparar', { tipo, alvo, operacao }); }
      catch { ctx.avisar('Não foi possível preparar a operação. Nenhuma confirmação foi enviada.', true); }
    }, operacao === 'parar' ? 'perigo' : 'sutil');
    controle.disabled = !atual || (operacao === 'iniciar' ? emExecucao : !emExecucao);
    controle.setAttribute('aria-label', `${rotulo} ${alvo}`);
    acoes.append(controle);
  }
  return acoes;
}

function tabelaContainers(ctx: ContextoTela, recebidos: Registro[], atual: boolean, grupo: string): HTMLElement {
  const rolagem = el('div', undefined, 'rolagem-tabela');
  rolagem.tabIndex = 0;
  rolagem.dataset.preservarRolagem=`containers:${grupo}`;
  rolagem.setAttribute('role', 'region');
  rolagem.setAttribute('aria-label', `Containers Docker · ${grupo}`);
  const tabela = el('table', undefined, 'tabela');
  const legenda = el('caption', `${grupo} · estado e recursos informados pelo coletor do HomeLab`);
  const cabecalho = el('thead'); const titulos = el('tr');
  for (const titulo of ['Container', 'Execução', 'Saúde', 'CPU', 'Memória', 'Operações']) { const celula = el('th', titulo); celula.scope = 'col'; titulos.append(celula); }
  cabecalho.append(titulos);
  const corpo = el('tbody');
  for (const registro of recebidos) {
    const nome = texto(registro.nome);
    const linha = el('tr'); const identificacao = el('th'); identificacao.scope = 'row';
    identificacao.append(el('strong', nome));
    const detalhes = el('details'); detalhes.append(el('summary', 'Detalhes'));
    const reinicios = numero(registro.reinicios);
    detalhes.append(el('p', `Imagem: ${texto(registro.imagem)}`, 'nota'),
      el('p', `Reinícios registrados: ${formatarNumero(reinicios, '', 0)}`, 'nota'),
      el('p', `Limite de memória informado: ${formatarBytes(registro.memoria_limite_bytes)}`, 'nota'));
    identificacao.append(detalhes);
    const observado = classificarServico(registro, atual);
    const execucao = el('td'); execucao.append(status(observado.rotulo, observado.tom)); execucao.title = observado.detalhe;
    const saude = registro.estado !== 'running' ? 'Sem execução atual' : registro.saude === 'healthy' ? 'Saudável' : registro.saude === 'unhealthy' ? 'Com falha' : registro.saude === 'starting' ? 'Inicializando' : 'Sem healthcheck informado';
    const operacoes = el('td'); operacoes.append(acoesAdministrativas(ctx, 'container', nome, texto(registro.estado, ''), atual));
    linha.append(identificacao, execucao, el('td', atual ? saude : 'Indisponível'),
      el('td', formatarNumero(atual ? registro.cpu_pct : null, '%')),
      el('td', formatarBytes(atual ? registro.memoria_bytes : null)), operacoes);
    corpo.append(linha);
  }
  tabela.append(legenda, cabecalho, corpo); rolagem.append(tabela);
  return rolagem;
}

function listaUnidades(ctx: ContextoTela, registros: Registro[], atual: boolean): HTMLElement {
  const bloco = painel('Serviços do sistema', 'Unidades enumeradas pelo coletor');
  bloco.className += ' servicos-unidades';
  if (!registros.length) { bloco.append(vazio('Nenhuma unidade recebida', 'O estado dos serviços não está disponível nesta atualização.')); return bloco; }
  const conjunto = el('div', undefined, 'lista-linhas');
  for (const registro of registros) {
    const nome = texto(registro.nome);
    const linha = el('section', undefined, 'linha-dado');
    const estado = atual ? texto(registro.estado, '') : '';
    const observado = classificarServico(registro, atual, 'servico'), papel = classificarPapelServico(registro);
    linha.append(el('h3', nome, 'subtitulo'), status(observado.rotulo, observado.tom));
    linha.append(el('p', `${papel.rotulo} · ${observado.detalhe}`, 'nota'));
    linha.append(el('p', `${registro.escopo === 'usuario' ? 'Usuário' : registro.escopo === 'sistema' ? 'Sistema' : 'Escopo não informado'} · ${atual ? texto(registro.subestado) : 'Atualização pendente'}`, 'nota'));
    const dependencias = nomes(registro.dependencias);
    if (dependencias.length) {
      const detalhe = el('details'); detalhe.append(el('summary', `Dependências informadas (${dependencias.length})`));
      const itens = el('ul'); for (const dependencia of dependencias.slice(0, 32)) itens.append(el('li', dependencia));
      detalhe.append(itens); linha.append(detalhe);
    }
    linha.append(acoesAdministrativas(ctx, 'servico', nome, estado, atual));
    conjunto.append(linha);
  }
  bloco.append(conjunto); return bloco;
}

export function desenharServicos(ctx: ContextoTela): HTMLElement {
  const raiz = el('div', undefined, 'tela-servicos pagina-operacional');
  const recebimento = atualizacao(ctx);
  const contexto = el('header', undefined, 'pagina-contexto');
  const titulo = el('div', undefined, 'pagina-contexto-titulo');
  titulo.append(icone('servicos'), el('h2', 'Serviços & Docker'));
  contexto.append(titulo, status(!ctx.dados ? 'Sem coleta recebida' : recebimento.atual ? 'Coleta atual' : 'Atualização pendente', recebimento.atual ? 'ok' : 'neutro'));
  raiz.append(contexto);
  if (!ctx.dados) { raiz.append(vazio('Aguardando os serviços', 'Conecte ao Home Assistant para consultar o HomeLab.')); return raiz; }
  const host = objeto(ctx.dados.host);
  const containers = lista(host.containers);
  const unidades = lista(host.servicos);
  const faixa = el('div', undefined, 'barra-acoes servicos-coleta');
  faixa.append(status(recebimento.atual ? 'Coleta atual' : 'Atualização pendente', recebimento.atual ? 'ok' : 'alerta'), el('p', `Última coleta: ${recebimento.descricao}`, 'nota'));
  raiz.append(faixa);
  const docker = painel('Containers Docker', `${containers.length} containers recebidos do HomeLab`);
  docker.className += ' servicos-docker';
  if (!containers.length) docker.append(vazio('Sem lista de containers', 'Não foi possível consultar o Docker nesta coleta.'));
  else for (const grupo of agruparServicosPorPapel(containers)) {
    const secao = el('section'); secao.dataset.categoriaServico = grupo.categoria;
    secao.append(el('h3', `${grupo.rotulo} · ${grupo.itens.length}`, 'subtitulo'), el('p', grupo.detalhe, 'nota'),
      tabelaContainers(ctx, grupo.itens, recebimento.atual, grupo.rotulo));
    docker.append(secao);
  }
  const grade = el('div', undefined, 'servicos-grade');
  grade.append(docker, listaUnidades(ctx, unidades, recebimento.atual)); raiz.append(grade);
  const integracoes = lista(ctx.central?.servicos);
  if (integracoes.length) {
    const centralAtual = derivarOperacao(ctx).centralAtual;
    const conexoes = painel('Disponibilidade das integrações', 'Verificações das interfaces dos serviços');
    conexoes.className += ' servicos-conexoes';
    const listaConexoes = el('div', undefined, 'lista-linhas');
    for (const servico of integracoes) {
      const linha = el('div', undefined, 'linha-dado');
      const papel = classificarPapelServico(servico), legado = papel.categoria === 'legado';
      const rotulo = !centralAtual ? 'Sem leitura atual' : legado ? servico.disponivel === true ? 'Legado · sonda disponível' : 'Legado · indisponível' :
        servico.id === 'assistente' ? servico.disponivel === true ? 'Configurado' : 'Sem configuração confirmada' : servico.disponivel === true ? 'Sonda disponível' : 'Indisponível';
      linha.append(el('strong', texto(servico.nome, texto(servico.id))), status(rotulo, !centralAtual || legado || servico.id === 'assistente' ? 'neutro' : servico.disponivel === true ? 'ok' : 'alerta'),
        el('p', `${papel.rotulo} · ${texto(servico.detalhe, 'Sem detalhe recebido')}`, 'nota'));
      listaConexoes.append(linha);
    }
    conexoes.append(listaConexoes); grade.append(conexoes);
  }
  raiz.append(el('p', 'Operações administrativas aparecem somente para os alvos autorizados pelo backend e exigem revisão antes da execução.', 'nota'));
  return raiz;
}
