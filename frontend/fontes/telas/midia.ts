import type { ContextoTela, Registro, ResultadoMidia } from '../tipos.js';
import { botao, campo, el, formatarNumero, horario, icone, instante, lista, numero, objeto, painel, status, texto, vazio } from '../dom.js';

export class TelaMidia {
  readonly elemento = el('div', undefined, 'tela-midia pagina-operacional');
  private readonly player = painel('Na TV do quarto');
  private readonly resultado = el('div', undefined, 'resultado-midia');
  private tipo: 'filme' | 'serie' = 'filme';
  private readonly busca = campo('Título, idioma ou escolha');
  private readonly temporada = campo('Temporada', 'number');
  private readonly episodio = campo('Episódio', 'number');
  private readonly camposSerie = el('div', undefined, 'grade-dupla');
  private preparando = false;
  private revisaoId?: string;

  constructor(private readonly ctx: ContextoTela) {
    this.elemento.append(this.player);
    const pesquisa = painel('O que vamos assistir?', 'Pesquise, confira a seleção e escolha quando reproduzir.');
    pesquisa.classList.add('midia-pesquisa');this.player.classList.add('midia-player');
    const abas = el('div', undefined, 'segmentos'); abas.setAttribute('aria-label', 'Tipo de conteúdo');
    for (const [tipo, rotulo] of [['filme', 'Filmes'], ['serie', 'Séries']] as const) {
      const controle = botao(rotulo, () => {
        this.tipo = tipo; this.resultado.replaceChildren(); this.revisaoId = undefined;
        for (const filho of abas.children) filho.setAttribute('aria-pressed', String(filho === controle));
        this.camposSerie.hidden = tipo !== 'serie';
      }, 'sutil');
      controle.setAttribute('aria-pressed', String(tipo === this.tipo)); abas.append(controle);
    }
    const formulario = el('form', undefined, 'formulario-midia');
    this.busca.entrada.required = true; this.busca.entrada.maxLength = 300; this.busca.entrada.placeholder = 'Ex.: Wolverine Imortal dublado';
    for (const entrada of [this.temporada.entrada, this.episodio.entrada]) { entrada.min = '1'; entrada.max = '10000'; entrada.step = '1'; }
    this.camposSerie.append(this.temporada.elemento, this.episodio.elemento); this.camposSerie.hidden = true;
    const pesquisar = el('button', 'Pesquisar', 'botao botao-primario'); pesquisar.type = 'submit';
    formulario.append(this.busca.elemento, this.camposSerie, pesquisar);
    formulario.addEventListener('submit', evento => { evento.preventDefault(); void this.preparar(this.pedido()); });
    const atalhos = el('div', undefined, 'barra-acoes');
    atalhos.append(botao('Continuar série', async () => { this.tipo = 'serie'; await this.preparar({ operacao: 'preparar_serie', acao: 'continuar' }); }),
      botao('Próximo episódio', async () => { this.tipo = 'serie'; await this.preparar({ operacao: 'preparar_serie', acao: 'proximo' }); }));
    pesquisa.append(abas, formulario, atalhos, this.resultado); this.elemento.append(pesquisa);
    const youtube = painel('YouTube', 'Abrir o aplicativo na TV do quarto');
    youtube.classList.add('midia-aplicativos');
    youtube.append(botao('Abrir YouTube na TV', async () => { await this.ctx.acao('midia', { operacao: 'youtube' }); }), el('p', 'A abertura preserva uma reprodução em andamento. O resultado depende da confirmação da TV Box.', 'nota'));
    const historico = painel('De onde você parou', 'Último filme incompleto e último episódio registrados pela Luna');
    historico.classList.add('midia-historico');
    const registros = el('div', undefined, 'lista-linhas');
    historico.append(botao('Consultar últimos registros', async () => {
      const resposta = objeto(await this.ctx.acao('midia', { operacao: 'historico' })); registros.replaceChildren();
      for (const item of lista(resposta.itens)) {
        const linha = el('article', undefined, 'linha-dado'); linha.append(el('h3', texto(item.titulo)),
          el('p', `${item.tipo === 'serie' ? `Série · T${texto(item.temporada, '?')} E${texto(item.episodio, '?')}` : 'Filme'} · ${formatarNumero(item.posicao_segundos, ' s', 0)}`, 'nota')); registros.append(linha);
      }
      if (!registros.children.length) registros.append(el('p', texto(resposta.resposta), 'nota'));
    }), registros, el('p', 'Para retomar um filme, peça à Luna na conversa. A retomada direta com revisão de título ainda não é oferecida por este controle.', 'nota'));
    this.elemento.replaceChildren(pesquisa,this.player,historico,youtube); this.atualizar();
  }
  private pedido(escolha?: number): Registro {
    if (this.tipo === 'filme') return { operacao: 'preparar_filme', mensagem: escolha === undefined ? this.busca.entrada.value.trim() : String(escolha) };
    const dados: Registro = { operacao: 'preparar_serie', acao: 'selecionar' };
    if (escolha !== undefined) dados.escolha = escolha;
    else if (this.busca.entrada.value.trim()) dados.titulo = this.busca.entrada.value.trim();
    if (this.temporada.entrada.value) dados.temporada = Number(this.temporada.entrada.value);
    if (this.episodio.entrada.value) dados.episodio = Number(this.episodio.entrada.value);
    return dados;
  }
  private async preparar(dados: Registro): Promise<void> {
    if (this.preparando) return;
    this.preparando = true; this.revisaoId = undefined;
    this.resultado.replaceChildren(status('Pesquisando no catálogo…', 'neutro'));
    try {
      const resposta = objeto(await this.ctx.acao('midia', dados)) as ResultadoMidia;
      this.exibirResultado(resposta);
    } catch { this.resultado.replaceChildren(vazio('Pesquisa não concluída', 'Confira a conexão antes de tentar novamente. Nenhuma reprodução foi solicitada pela pesquisa.')); }
    finally { this.preparando = false; }
  }
  private exibirResultado(resposta: ResultadoMidia): void {
    this.resultado.replaceChildren(el('p', texto(resposta.resposta, 'Confira o resultado da pesquisa.')));
    for (const opcao of resposta.opcoes ?? []) {
      const detalhes = [opcao.ano, opcao.temporada === undefined ? '' : `T${opcao.temporada}`, opcao.episodio === undefined ? '' : `E${opcao.episodio}`].filter(Boolean).join(' · ');
      const escolha = botao(`${opcao.indice}. ${opcao.titulo}${detalhes ? ` · ${detalhes}` : ''}`, async () => { await this.preparar(this.pedido(opcao.indice)); }, 'sutil');
      escolha.classList.add('opcao-midia'); this.resultado.append(escolha);
    }
    const revisao = resposta.revisao;
    if (!revisao) return;
    this.revisaoId = revisao.id;
    const ficha = el('section', undefined, 'revisao-midia');
    ficha.append(el('span', 'Pronto para assistir', 'nota'), el('h3', revisao.titulo));
    if (revisao.temporada !== undefined) ficha.append(el('p', `Temporada ${revisao.temporada} · Episódio ${revisao.episodio ?? 'não informado'}`));
    const executar = botao('Reproduzir na TV', async () => {
      if (this.revisaoId !== revisao.id || (instante(revisao.expira_em) ?? 0) <= Date.now()) {
        this.ctx.avisar('A seleção expirou. Pesquise novamente.', true); return;
      }
      this.revisaoId = undefined; executar.disabled = true;
      try { const resultado = objeto(await this.ctx.acao('midia', { operacao: 'executar', revisao_id: revisao.id })); this.resultado.replaceChildren(el('p', texto(resultado.resposta))); }
      catch { this.resultado.replaceChildren(el('p', 'Resultado incerto. Consulte o player antes de repetir.')); }
    }, 'primario');
    const cancelar = botao('Descartar seleção', async () => {
      this.revisaoId = undefined;
      await this.ctx.acao('midia', { operacao: 'cancelar_preparo', revisao_id: revisao.id }); this.resultado.replaceChildren();
    }, 'sutil');
    ficha.append(el('p', `Seleção válida até ${horario(revisao.expira_em)}.`, 'nota'), executar, cancelar); this.resultado.append(ficha);
  }
  atualizar(): void {
    // Atualizações de reprodução não deslocam o foco dos controles da TV.
    const foco = this.player.getRootNode() instanceof ShadowRoot ? (this.player.getRootNode() as ShadowRoot).activeElement : document.activeElement;
    if (foco && this.player.contains(foco)) return;
    const midia = objeto(this.ctx.central?.midia);
    const estados: Record<string, string> = { playing: 'Reproduzindo', paused: 'Pausado', idle: 'Em espera', off: 'Desligado', standby: 'Em espera', unavailable: 'Indisponível', unknown: 'Sem leitura' };
    const cabecalho = el('header', undefined, 'painel-cabecalho'); cabecalho.append(el('h2', 'Na TV do quarto'), status(estados[texto(midia.estado, '')] ?? 'Sem leitura', midia.estado === 'playing' ? 'ok' : 'neutro'));
    const sinal=el('div',undefined,'midia-sinal');sinal.append(icone('midia'));sinal.setAttribute('aria-hidden','true');
    this.player.replaceChildren(cabecalho,sinal);
    this.player.append(el('h3', texto(midia.titulo, midia.disponivel === true ? 'Nenhum título informado' : 'Player indisponível'), 'titulo-midia'),
      el('p', texto(midia.aplicativo, 'Aplicativo não informado'), 'nota'));
    if (numero(midia.duracao) !== null && numero(midia.posicao) !== null) this.player.append(el('p', `${formatarNumero(midia.posicao, ' s', 0)} / ${formatarNumero(midia.duracao, ' s', 0)}`, 'medida-valor'));
    const acoes = el('div', undefined, 'barra-acoes');
    const tipoControle = el('select'); tipoControle.setAttribute('aria-label', 'Conteúdo para controlar');
    for (const [valor, rotulo] of [['filme', 'Filme da Luna'], ['serie', 'Série da Luna']]) { const opcao = el('option', rotulo); opcao.value = valor ?? ''; tipoControle.append(opcao); }
    tipoControle.value = this.tipo;
    tipoControle.addEventListener('change', () => { this.tipo = tipoControle.value === 'serie' ? 'serie' : 'filme'; });
    acoes.append(tipoControle);
    for (const [acao, rotulo] of [['pausar', 'Pausar'], ['retomar', 'Retomar'], ['parar', 'Parar']] as const) {
      const controle = botao(rotulo, async () => { await this.ctx.acao('midia', { operacao: 'controlar', tipo: tipoControle.value, acao }); }); controle.disabled = midia.disponivel !== true; acoes.append(controle);
    }
    acoes.append(botao('Volume −', async () => { await this.ctx.acao('midia', { operacao: 'volume', acao: 'diminuir', passos: 1 }); }), botao('Volume +', async () => { await this.ctx.acao('midia', { operacao: 'volume', acao: 'aumentar', passos: 1 }); }));
    this.player.append(acoes, el('p', `Fonte: Home Assistant · ${horario(midia.atualizado_em)}`, 'nota'));
  }
}
