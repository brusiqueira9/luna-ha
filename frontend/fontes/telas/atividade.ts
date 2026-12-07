import type { ContextoTela, Registro } from '../tipos.js';
import { botao, campo, el, formatarNumero, instante, lista, numero, objeto, painel, status, texto, vazio } from '../dom.js';

function dataCompleta(valor: unknown): string {
  const momento = instante(valor);
  return momento === null ? 'Sem horário registrado' : new Date(momento).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function formulario(nome: string): HTMLFormElement {
  const elemento = el('form', undefined, 'formulario-atividade');
  elemento.id = `atividade-${nome}`;
  elemento.dataset.preservar = 'true';
  elemento.addEventListener('input', () => { elemento.dataset.sujo = 'true'; });
  return elemento;
}

function entrada(rotulo: string, nome: string, tipo = 'text'): ReturnType<typeof campo> {
  const controle = campo(rotulo, tipo);
  controle.entrada.name = nome;
  controle.entrada.id = `atividade-${nome}`;
  controle.elemento.htmlFor = controle.entrada.id;
  return controle;
}

function seletor(rotulo: string, nome: string, opcoes: readonly (readonly [string, string])[]): { elemento: HTMLLabelElement; entrada: HTMLSelectElement } {
  const elemento = el('label', undefined, 'campo');
  const controle = el('select'); controle.name = nome; controle.id = `atividade-${nome}`;
  elemento.htmlFor = controle.id; elemento.append(el('span', rotulo, 'campo-rotulo'));
  for (const [valor, titulo] of opcoes) { const opcao = el('option', titulo); opcao.value = valor; controle.append(opcao); }
  elemento.append(controle); return { elemento, entrada: controle };
}

function envio(rotulo: string): HTMLButtonElement {
  const controle = el('button', rotulo, 'botao botao-primario'); controle.type = 'submit'; return controle;
}

async function operar(ctx: ContextoTela, acao: string, dados: Registro): Promise<Registro> {
  return objeto(await ctx.acao('plataforma', { acao, dados }));
}

function ligarEnvio(form: HTMLFormElement, controle: HTMLButtonElement, retorno: HTMLElement, acao: () => Promise<string>): void {
  let enviando = false;
  form.addEventListener('submit', evento => {
    evento.preventDefault();
    if (enviando || !form.reportValidity()) return;
    enviando = true; controle.disabled = true; retorno.textContent = 'Aguardando o resultado…';
    void acao().then(mensagem => {
      retorno.textContent = mensagem; form.dataset.sujo = 'false';
    }).catch(() => {
      retorno.textContent = 'Não foi possível confirmar o resultado. Atualize o estado antes de repetir a solicitação.';
    }).finally(() => { enviando = false; controle.disabled = false; });
  });
}

/** Datas do formulário pertencem explicitamente a São Paulo, independente do navegador. */
function horarioSaoPaulo(valor: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(valor)) throw new Error('Horário inválido');
  const horario = `${valor}:00-03:00`;
  const data = new Date(horario);
  if (!Number.isFinite(data.getTime()) || data.getTime() <= Date.now()) throw new Error('Escolha um horário futuro');
  return horario;
}

function desenharAgenda(ctx: ContextoTela, operacional: Registro): HTMLElement {
  const bloco = painel('Agenda da Luna', 'Tarefas, lembretes e alertas persistidos no HomeLab');
  const conjunto = el('div', undefined, 'lista-linhas');
  const registros = lista(operacional.tarefas);
  for (const registro of registros.slice().sort((a, b) => (numero(a.quando) ?? Infinity) - (numero(b.quando) ?? Infinity))) {
    const item = el('article', undefined, 'linha-dado');
    const detalhes = el('div'); detalhes.append(el('h3', texto(registro.titulo), 'subtitulo'), el('p', `${texto(registro.tipo)} · ${registro.quando === null ? 'Sem agendamento' : dataCompleta(registro.quando)}${registro.recorrencia === 'diaria' ? ' · Diário' : registro.recorrencia === 'semanal' ? ' · Semanal' : ''}`, 'nota'));
    const estado = texto(registro.estado); item.append(detalhes, status(estado, estado === 'pendente' ? 'alerta' : 'neutro'));
    if (registro.estado === 'pendente') {
      const acoes = el('div', undefined, 'barra-acoes');
      for (const [operacao, rotulo] of [['concluir', 'Concluir'], ['cancelar', 'Cancelar']] as const) {
        const controle = botao(rotulo, async () => {
          controle.disabled = true;
          try {
            const resposta = await operar(ctx, 'tarefas', { operacao, id: registro.id });
            const resultado = objeto(resposta.tarefa);
            if (resultado.estado === (operacao === 'cancelar' ? 'cancelada' : 'concluida')) {
              ctx.avisar(operacao === 'cancelar' ? 'Tarefa cancelada no HomeLab.' : 'Tarefa concluída no HomeLab.');
              item.replaceChildren(el('strong', texto(registro.titulo)), status(texto(resultado.estado)));
            } else ctx.avisar('O serviço não confirmou a alteração da tarefa.', true);
          } finally { controle.disabled = false; }
        }, 'sutil'); acoes.append(controle);
      }
      item.append(acoes);
    }
    conjunto.append(item);
  }
  if (!registros.length) conjunto.append(vazio('Nenhum compromisso registrado', 'Crie uma tarefa ou agende um lembrete abaixo.'));
  bloco.append(conjunto);
  const detalhes = el('details'); detalhes.append(el('summary', 'Adicionar à agenda'));
  const form = formulario('agenda');
  const titulo = entrada('O que você quer lembrar?', 'titulo-tarefa'); titulo.entrada.required = true; titulo.entrada.maxLength = 200;
  const tipo = seletor('Tipo', 'tipo-tarefa', [['tarefa', 'Tarefa'], ['lembrete', 'Lembrete'], ['alarme', 'Alarme'], ['temporizador', 'Temporizador']]);
  const quando = entrada('Data e horário · São Paulo', 'quando-tarefa', 'datetime-local');
  const segundos = entrada('Duração · segundos', 'segundos-tarefa', 'number'); segundos.entrada.min = '1'; segundos.entrada.max = '604800'; segundos.entrada.step = '1';
  const recorrencia = seletor('Repetição', 'recorrencia-tarefa', [['nenhuma', 'Não repetir'], ['diaria', 'Diariamente'], ['semanal', 'Semanalmente']]);
  const ajustar = (): void => {
    const temporizador = tipo.entrada.value === 'temporizador';
    segundos.elemento.hidden = !temporizador; segundos.entrada.disabled = !temporizador; segundos.entrada.required = temporizador;
    quando.elemento.hidden = temporizador; quando.entrada.disabled = temporizador; quando.entrada.required = !temporizador && tipo.entrada.value !== 'tarefa';
    recorrencia.elemento.hidden = temporizador; recorrencia.entrada.disabled = temporizador;
  };
  tipo.entrada.addEventListener('change', ajustar); ajustar();
  const controle = envio('Salvar na agenda'); const retorno = el('p', undefined, 'nota'); retorno.setAttribute('role', 'status');
  form.append(titulo.elemento, tipo.elemento, quando.elemento, segundos.elemento, recorrencia.elemento, controle, retorno);
  ligarEnvio(form, controle, retorno, async () => {
    const dados: Registro = { operacao: 'criar', titulo: titulo.entrada.value.trim(), tipo: tipo.entrada.value };
    if (tipo.entrada.value === 'temporizador') dados.segundos = Number(segundos.entrada.value);
    else {
      if (quando.entrada.value) dados.quando = horarioSaoPaulo(quando.entrada.value);
      dados.recorrencia = recorrencia.entrada.value;
    }
    const resposta = await operar(ctx, 'tarefas', dados);
    if (objeto(resposta.tarefa).estado !== 'pendente') return 'A tarefa não foi confirmada pelo HomeLab.';
    return 'Salvo na agenda do HomeLab. Alertas usam a saída de áudio configurada na Luna.';
  });
  detalhes.append(form); bloco.append(detalhes); return bloco;
}

function desenharRegras(ctx: ContextoTela, operacional: Registro): HTMLElement {
  const bloco = painel('Regras de alerta', 'As regras notificam sobre recursos do HomeLab. Nenhuma regra executa comandos.');
  const conjunto = el('div', undefined, 'lista-linhas');
  const registros = lista(operacional.regras);
  for (const registro of registros) {
    const item = el('article', undefined, 'linha-dado');
    const metrica = registro.metrica === 'cpu_pct' ? 'CPU' : registro.metrica === 'ram_pct' ? 'Memória' : registro.metrica === 'disco_pct' ? 'Disco' : texto(registro.metrica);
    item.append(el('h3', texto(registro.nome), 'subtitulo'), status(registro.ativa === true ? 'Ativa' : 'Inativa', registro.ativa === true ? 'ok' : 'neutro'),
      el('p', `${metrica} acima de ${formatarNumero(registro.limiar, '%')} · intervalo mínimo ${formatarNumero(registro.cooldown, ' s', 0)} · versão ${formatarNumero(registro.versao, '', 0)}`, 'nota'));
    const retorno = el('p', undefined, 'nota'); retorno.setAttribute('role', 'status');
    const acoes = el('div', undefined, 'barra-acoes');
    const ativar = botao(registro.ativa === true ? 'Desativar' : 'Ativar regra', async () => {
      ativar.disabled = true;
      try {
        const resposta = await operar(ctx, 'regras', { operacao: registro.ativa === true ? 'desativar' : 'ativar', id: registro.id, versao: registro.versao });
        const resultado = objeto(resposta.regra);
        retorno.textContent = resultado.ativa === true ? 'Regra ativa no HomeLab.' : resultado.ativa === false ? 'Regra desativada no HomeLab.' : 'A alteração não foi confirmada.';
      } catch { retorno.textContent = 'A alteração não foi confirmada. Atualize as regras antes de repetir.'; }
    });
    ativar.disabled = registro.ativa !== true && registro.versao_validada !== registro.versao;
    const simular = botao('Simular esta versão', async () => {
      simular.disabled = true;
      try {
        const resposta = await operar(ctx, 'regras', { operacao: 'simular', id: registro.id, versao: registro.versao });
        const simulacao = objeto(resposta.simulacao), regra = objeto(resposta.regra);
        if (simulacao.valida === true && regra.versao_validada === registro.versao && regra.versao === registro.versao) {
          const valor = numero(simulacao.valor_atual);
          retorno.textContent = valor === null ? 'Versão validada sem efeitos. Não há leitura atual para avaliar o disparo.' : `Simulação sem efeitos: ${formatarNumero(valor, '%')}. ${simulacao.dispararia === true ? 'O alerta dispararia nessa leitura.' : 'O alerta não dispararia nessa leitura.'}`;
          if (registro.ativa !== true) ativar.disabled = false;
        } else retorno.textContent = 'A simulação não validou esta versão.';
      } catch { retorno.textContent = 'Não foi possível validar a versão. Atualize o estado antes de repetir.'; }
      finally { simular.disabled = false; }
    }, 'sutil');
    acoes.append(simular, ativar); item.append(acoes, retorno); conjunto.append(item);
  }
  if (!registros.length) conjunto.append(vazio('Nenhuma regra registrada', 'Crie uma regra, simule a leitura e ative a versão revisada.'));
  bloco.append(conjunto);
  const detalhes = el('details'); detalhes.append(el('summary', 'Criar regra de alerta'));
  const form = formulario('regra');
  const nome = entrada('Nome da regra', 'nome-regra'); nome.entrada.required = true; nome.entrada.maxLength = 100;
  const metrica = seletor('Recurso observado', 'metrica-regra', [['cpu_pct', 'CPU'], ['ram_pct', 'Memória'], ['disco_pct', 'Disco']]);
  const limiar = entrada('Alertar acima de · %', 'limiar-regra', 'number'); limiar.entrada.required = true; limiar.entrada.min = '0'; limiar.entrada.max = '100'; limiar.entrada.step = '0.1';
  const intervalo = entrada('Intervalo mínimo entre alertas · segundos', 'intervalo-regra', 'number'); intervalo.entrada.required = true; intervalo.entrada.min = '60'; intervalo.entrada.max = '2147483647'; intervalo.entrada.step = '1';
  const controle = envio('Salvar regra inativa'); const retorno = el('p', undefined, 'nota'); retorno.setAttribute('role', 'status');
  form.append(nome.elemento, metrica.elemento, limiar.elemento, intervalo.elemento, controle, retorno);
  ligarEnvio(form, controle, retorno, async () => {
    const resposta = await operar(ctx, 'regras', { operacao: 'salvar', nome: nome.entrada.value.trim(), metrica: metrica.entrada.value,
      limiar: Number(limiar.entrada.value), cooldown: Number(intervalo.entrada.value) });
    const regra = objeto(resposta.regra);
    return regra.ativa === false && typeof regra.id === 'string' ? 'Regra salva inativa. Atualize a lista, simule e ative a versão desejada.' : 'O HomeLab não confirmou a criação da regra.';
  });
  detalhes.append(form); bloco.append(detalhes); return bloco;
}

function desenharMemorias(ctx: ContextoTela, operacional: Registro): HTMLElement {
  const bloco = painel('Memória autorizada', 'Registros explícitos da Luna. A conversa deste navegador não é salva aqui automaticamente.');
  const conjunto = el('div', undefined, 'lista-linhas');
  const registros = lista(operacional.memorias);
  for (const registro of registros) {
    const item = el('article', undefined, 'linha-dado'); item.append(el('p', texto(registro.texto)));
    const revisar = botao('Revisar exclusão', () => {
      revisar.disabled = true;
      const confirmacao = el('div', undefined, 'barra-acoes');
      confirmacao.append(el('span', 'Excluir este registro da memória autorizada?', 'nota'), botao('Excluir registro', async () => {
        const resposta = await operar(ctx, 'memorias', { operacao: 'excluir', id: registro.id });
        if (Array.isArray(resposta.memorias) && !lista(resposta.memorias).some(memoria => memoria.id === registro.id)) {
          item.replaceChildren(el('p', 'Registro excluído da memória autorizada.', 'nota'));
        } else ctx.avisar('Não foi possível confirmar a exclusão da memória.', true);
      }, 'perigo'), botao('Manter registro', () => { confirmacao.remove(); revisar.disabled = false; }, 'sutil'));
      item.append(confirmacao);
    }, 'sutil');
    item.append(revisar); conjunto.append(item);
  }
  if (!registros.length) conjunto.append(vazio('Nenhum registro de memória', 'Salve apenas as informações que você quer manter para a Luna.'));
  bloco.append(conjunto);
  const detalhes = el('details'); detalhes.append(el('summary', 'Salvar uma memória'));
  const form = formulario('memoria');
  const conteudo = entrada('Informação autorizada', 'texto-memoria'); conteudo.entrada.required = true; conteudo.entrada.maxLength = 500;
  const controle = envio('Salvar memória'); const retorno = el('p', undefined, 'nota'); retorno.setAttribute('role', 'status');
  form.append(conteudo.elemento, controle, retorno);
  ligarEnvio(form, controle, retorno, async () => {
    const conteudoNovo = conteudo.entrada.value.trim();
    const resposta = await operar(ctx, 'memorias', { operacao: 'salvar', texto: conteudoNovo });
    return lista(resposta.memorias).some(item => item.texto === conteudoNovo) ? 'Memória salva no HomeLab.' : 'O HomeLab não confirmou a memória.';
  }); detalhes.append(form); bloco.append(detalhes);
  return bloco;
}

function desenharAutomacoes(ctx: ContextoTela): HTMLElement {
  const bloco = painel('Automações do Home Assistant', 'Estado e última execução informados pela integração');
  const automacoes = lista(objeto(ctx.central?.casa).automacoes);
  for (const automacao of automacoes) {
    const item = el('div', undefined, 'linha-dado'); item.append(el('strong', texto(automacao.nome)),
      status(automacao.estado === 'on' ? 'Habilitada' : automacao.estado === 'off' ? 'Desabilitada' : 'Indisponível', automacao.estado === 'on' ? 'ok' : 'neutro'),
      el('p', `Última execução: ${dataCompleta(automacao.ultima_execucao)}`, 'nota'));
    bloco.append(item);
  }
  if (!automacoes.length) bloco.append(vazio('Nenhuma automação recebida', 'A lista depende do inventário disponível no Home Assistant.'));
  return bloco;
}

function desenharHistorico(ctx: ContextoTela, operacional: Registro): HTMLElement {
  const bloco = painel('Atividade registrada', 'Eventos reais da Luna, auditoria operacional e incidentes do HomeLab');
  const filtro = seletor('Exibir', 'filtro-eventos', [['todos', 'Toda a atividade'], ['incidente', 'Incidentes'], ['auditoria', 'Auditoria'], ['evento', 'Eventos da Luna']]);
  bloco.append(filtro.elemento);
  const conjunto = el('ol', undefined, 'lista-atividade');
  conjunto.tabIndex=0;conjunto.setAttribute('aria-label','Eventos registrados; role para consultar a cronologia');
  conjunto.dataset.preservarRolagem='cronologia';
  const eventos = [
    ...lista(operacional.incidentes).map(item => ({ ...item, categoria: 'incidente' })),
    ...lista(operacional.auditoria).map(item => ({ ...item, categoria: 'auditoria' })),
    ...lista(ctx.dados?.eventos).map(item => ({ ...item, categoria: 'evento' })),
  ].sort((a: Registro, b: Registro) => (instante(b.instante) ?? 0) - (instante(a.instante) ?? 0)).slice(0, 80);
  const preencher = (): void => {
    conjunto.replaceChildren();
    for (const evento of eventos as Registro[]) {
      if (filtro.entrada.value !== 'todos' && evento.categoria !== filtro.entrada.value) continue;
      const item = el('li', undefined, 'linha-dado');
      const titulo = evento.categoria === 'incidente' ? texto(evento.codigo, 'Incidente') : evento.categoria === 'auditoria' ? texto(evento.acao, 'Ação operacional') : texto(evento.tipo, 'Evento da Luna');
      const detalhe = evento.categoria === 'incidente' ? texto(evento.detalhe, '') : evento.categoria === 'auditoria' ? `${texto(evento.alvo, '')} · ${texto(evento.resultado, '')}` : texto(evento.origem, '');
      const horario = el('time', dataCompleta(evento.instante), 'nota'); const momento = instante(evento.instante);
      if (momento !== null) horario.dateTime = new Date(momento).toISOString();
      item.append(horario, el('strong', titulo), el('p', detalhe, 'nota')); conjunto.append(item);
    }
    if (!conjunto.children.length) conjunto.append(el('li', 'Nenhum evento recebido para este filtro.', 'nota'));
  };
  filtro.entrada.addEventListener('change', preencher); preencher(); bloco.append(conjunto); return bloco;
}

export function desenharAtividade(ctx: ContextoTela): HTMLElement {
  const raiz = el('div', undefined, 'tela-atividade pagina-operacional');
  const operacional = objeto(ctx.dados?.operacional);
  if (!ctx.dados) { raiz.append(vazio('Aguardando o estado operacional', 'Conecte ao Home Assistant para consultar a agenda e a atividade do HomeLab.')); return raiz; }
  const grade = el('div', undefined, 'grade-dupla atividade-planejamento');
  const agenda=desenharAgenda(ctx,operacional),regras=desenharRegras(ctx,operacional);
  agenda.classList.add('atividade-agenda');regras.classList.add('atividade-regras');grade.append(agenda,regras);
  const automacoes=desenharAutomacoes(ctx);automacoes.classList.add('atividade-automacoes');
  const historico=desenharHistorico(ctx,operacional);historico.classList.add('atividade-cronologia');
  raiz.append(historico,grade,automacoes);
  const privacidade = el('details',undefined,'atividade-privacidade'); privacidade.append(el('summary', 'Memória autorizada e preferências'));
  privacidade.append(desenharMemorias(ctx, operacional));
  const preferencias = objeto(operacional.preferencias);
  const formularioPreferencias = formulario('preferencias');
  const movimento = entrada('Reduzir movimentos da interface', 'movimento-reduzido', 'checkbox'); movimento.entrada.checked = preferencias.movimento_reduzido === true;
  const controle = envio('Salvar preferência'); const retorno = el('p', undefined, 'nota'); retorno.setAttribute('role', 'status');
  formularioPreferencias.append(movimento.elemento, controle, retorno);
  ligarEnvio(formularioPreferencias, controle, retorno, async () => {
    const resposta = await operar(ctx, 'preferencias', { valores: { movimento_reduzido: movimento.entrada.checked } });
    return objeto(resposta.preferencias).movimento_reduzido === movimento.entrada.checked ? 'Preferência salva no HomeLab.' : 'O HomeLab não confirmou a preferência.';
  }); privacidade.append(formularioPreferencias);
  raiz.append(privacidade); return raiz;
}
