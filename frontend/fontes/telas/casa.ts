import type { ContextoTela, Registro } from '../tipos.js';
import { botao, campo, el, icone, lista, numero, objeto, painel, status, texto, vazio } from '../dom.js';

export function desenharCasa(ctx: ContextoTela): HTMLElement {
  const raiz = el('div', undefined, 'tela-casa pagina-operacional');
  const casa = objeto(ctx.central?.casa);
  const inventarioEntidades = lista(casa.entidades);
  const contexto = el('header', undefined, 'pagina-contexto');
  const titulo = el('div', undefined, 'pagina-contexto-titulo');
  titulo.append(icone('casa'), el('h2', 'Smart Home'));
  const inventarioRecebido = inventarioEntidades.length + lista(casa.automacoes).length + lista(casa.scripts).length > 0;
  contexto.append(titulo, status(inventarioRecebido ? 'Inventário recebido' : 'Sem inventário recebido', 'neutro'));
  raiz.append(contexto);
  const entidades = inventarioEntidades.filter(entidade => texto(entidade.id, '').startsWith('light.') || Object.hasOwn(entidade, 'operavel'));
  const luzes = painel('Iluminação', 'Controle do ambiente conectado ao Home Assistant');
  luzes.className += ' casa-iluminacao';
  if (!entidades.length) luzes.append(vazio('Nenhuma luz recebida', 'Atualize a conexão para consultar o ambiente.'));
  for (const entidade of entidades) {
    const bloco = el('section', undefined, 'luz-ambiente');
    bloco.dataset.estado = entidade.estado === 'on' ? 'acesa' : entidade.estado === 'off' ? 'apagada' : 'indisponivel';
    const leitura = el('div', undefined, 'casa-ambiente-leitura');
    const simbolo = el('div', undefined, 'casa-ambiente-simbolo'); simbolo.append(icone('casa'));
    const identificacao = el('div', undefined, 'casa-ambiente-identidade');
    identificacao.append(el('h3', texto(entidade.nome)), status(entidade.estado === 'on' ? 'Acesa' : entidade.estado === 'off' ? 'Apagada' : 'Indisponível', entidade.estado === 'on' ? 'ok' : 'neutro'));
    const medida = el('div', undefined, 'casa-brilho-leitura');
    medida.append(el('span', 'Brilho informado', 'nota'), el('strong', numero(entidade.brilho_pct) === null ? 'Sem leitura' : `${entidade.brilho_pct}%`));
    leitura.append(simbolo, identificacao, medida); bloco.append(leitura);
    const controles = el('div', undefined, 'barra-acoes');
    for (const [operacao, rotulo] of [['ligar', 'Ligar'], ['desligar', 'Apagar']] as const) {
      const controle = botao(rotulo, async () => { await ctx.acao('luz', { operacao }); });
      controle.disabled = entidade.operavel !== true;
      controles.append(controle);
    }
    const brilho = campo('Brilho · %', 'range'); brilho.entrada.min = '1'; brilho.entrada.max = '100'; brilho.entrada.step = '1';
    brilho.entrada.value = String(numero(entidade.brilho_pct) ?? 50);
    brilho.entrada.disabled = entidade.operavel !== true;
    const valor = el('output', numero(entidade.brilho_pct) === null ? 'Sem leitura' : `${entidade.brilho_pct}%`);
    brilho.entrada.addEventListener('input', () => { valor.value = `${brilho.entrada.value}%`; });
    brilho.elemento.append(valor);
    const aplicar = botao('Aplicar brilho', async () => { await ctx.acao('luz', { operacao: 'brilho_absoluto', brilho_pct: Number(brilho.entrada.value) }); });
    aplicar.disabled = entidade.operavel !== true;
    controles.append(aplicar); bloco.append(controles, brilho.elemento);
    const avancado = el('details'); avancado.append(el('summary', 'Cor e temperatura'));
    const cores = el('div', undefined, 'barra-acoes');
    for (const cor of ['azul', 'vermelho', 'verde', 'roxo', 'rosa', 'branco']) {
      const controle = botao(cor, async () => { await ctx.acao('luz', { operacao: 'cor', cor }); }, 'sutil'); controle.disabled = entidade.operavel !== true; cores.append(controle);
    }
    const temperatura = campo('Temperatura de cor · K', 'number'); temperatura.entrada.min = '2000'; temperatura.entrada.max = '6500'; temperatura.entrada.step = '100'; temperatura.entrada.value = String(numero(entidade.temperatura_kelvin) ?? 4000);
    const aplicarTemperatura = botao('Aplicar temperatura', async () => {
      if (!temperatura.entrada.reportValidity()) return;
      await ctx.acao('luz', { operacao: 'temperatura', temperatura_kelvin: Number(temperatura.entrada.value) });
    }); aplicarTemperatura.disabled = entidade.operavel !== true;
    avancado.append(cores, temperatura.elemento, aplicarTemperatura); bloco.append(avancado); luzes.append(bloco);
  }
  const cenas = painel('Cenas do quarto', 'Ajustes definidos nas ferramentas da Luna');
  cenas.className += ' casa-cenas';
  const acoes = el('div', undefined, 'cenas');
  for (const [cena, titulo, descricao] of [['leitura', 'Leitura', 'Luz para se concentrar'], ['relaxar', 'Relaxar', 'Ambiente mais tranquilo'], ['cinema', 'Cinema', 'Preparar o ambiente'], ['dormir', 'Dormir', 'Encerrar o dia']]) {
    const controle = botao(`${titulo}`, async () => { await ctx.acao('luz', { operacao: 'cena', cena }); }, 'sutil');
    controle.append(el('span', descricao, 'nota')); controle.disabled = !entidades.some(item => item.operavel === true); acoes.append(controle);
  }
  cenas.append(acoes);
  const grade = el('div', undefined, 'grade-dupla casa-grade'); grade.append(luzes, cenas); raiz.append(grade);
  const inventario = painel('Entidades e automações', 'Estado publicado pelo Home Assistant');
  inventario.className += ' casa-inventario';
  const tabela = el('div', undefined, 'lista-linhas');
  for (const registro of [...inventarioEntidades, ...lista(casa.automacoes), ...lista(casa.scripts)] as Registro[]) {
    const linha = el('div', undefined, 'linha-dado'); linha.append(el('strong', texto(registro.nome)), el('span', texto(registro.estado)), el('code', texto(registro.id), 'nota')); tabela.append(linha);
  }
  if (!tabela.children.length) tabela.append(vazio('Aguardando inventário', 'As entidades aparecerão após uma consulta válida.'));
  inventario.append(tabela); raiz.append(inventario); return raiz;
}
