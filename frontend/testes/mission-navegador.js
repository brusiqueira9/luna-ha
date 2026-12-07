async (page) => {
  // QA exclusivo de localhost: retornos abaixo são fixtures, nunca telemetria de produção.
  const resultados = [], erros = [], externas = [], medicoes = [];
  const verificar = (valor, nome) => { if (!valor) throw new Error(nome); resultados.push(nome); };
  page.on('pageerror', erro => erros.push(erro.message));
  await page.route('**/*', rota => new URL(rota.request().url()).origin === 'http://127.0.0.1:4184' ? rota.continue() : (externas.push('externa bloqueada'), rota.abort()));
  await page.addInitScript(() => {
    window.medicaoMission32 = { desenhos: 0, buffers: 0, programas: 0, texturas: 0 };
    const contextos = new Map();
    const recursos = gl => {
      let entrada = contextos.get(gl);
      if (!entrada) { entrada = { gl, buffers: new Set(), programas: new Set(), texturas: new Set() }; contextos.set(gl, entrada); }
      return entrada;
    };
    window.lerRecursosMission32 = () => [...contextos.values()].map(entrada => ({ perdido: entrada.gl.isContextLost(), buffers: entrada.buffers.size, programas: entrada.programas.size, texturas: entrada.texturas.size }));
    for (const nome of ['drawElements', 'drawArrays']) {
      const original = WebGL2RenderingContext.prototype[nome];
      WebGL2RenderingContext.prototype[nome] = function (...args) { window.medicaoMission32.desenhos++; return original.apply(this, args); };
    }
    for (const [criar, remover, chave] of [['createBuffer', 'deleteBuffer', 'buffers'], ['createProgram', 'deleteProgram', 'programas'], ['createTexture', 'deleteTexture', 'texturas']]) {
      const originalCriar = WebGL2RenderingContext.prototype[criar], originalRemover = WebGL2RenderingContext.prototype[remover];
      WebGL2RenderingContext.prototype[criar] = function (...args) { const valor = originalCriar.apply(this, args); if (valor) recursos(this)[chave].add(valor); return valor; };
      WebGL2RenderingContext.prototype[remover] = function (valor) { recursos(this)[chave].delete(valor); return originalRemover.call(this, valor); };
    }
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1200, height: 672 });
  await page.goto('http://127.0.0.1:4184');
  await page.getByRole('heading', { name: 'Centro de comando do seu HomeLab.', exact: true }).waitFor();
  await page.evaluate(() => {
    const original = window.ambienteLuna.hass.callWS.bind(window.ambienteLuna.hass);
    window.cenarioMission32 = { nome: 'atual', cpu: 17.4, eventos: [], respostas: 0 };
    window.ambienteLuna.hass.callWS = async pedido => {
      const dados = await original(pedido), cenario = window.cenarioMission32;
      if (pedido.type !== 'aurora_conversa/plataforma' || pedido.acao !== 'consultar') return dados;
      cenario.respostas++;
      if (cenario.nome === 'falha') throw new Error('Falha de coleta do fixture isolado');
      dados.host.cpu_pct = cenario.cpu; dados.eventos = structuredClone(cenario.eventos);
      if (cenario.nome === 'antiga') {
        dados.coletado_em = Date.now() / 1000 - 600; dados.host.coletado_em = dados.coletado_em;
        dados.computadores.pc_principal.coletado_em = dados.coletado_em;
      }
      if (cenario.nome === 'pc-offline') {
        dados.computadores.pc_principal.estado = 'offline'; dados.computadores.pc_principal.atualizacao = 'antiga';
        dados.computadores.pc_principal.coletado_em = Date.now() / 1000 - 600;
      }
      if (cenario.nome === 'sem-medidas') {
        dados.host.cpu_pct = null; dados.host.ram_pct = null; dados.host.temp_cpu_c = null;
        dados.computadores.pc_principal.medidas = {};
      }
      if (cenario.nome === 'servicos') {
        dados.host.containers = [
          { nome: 'tarefa-encerrada', estado: 'exited', saude: null },
          { nome: 'saude-em-falha', estado: 'running', saude: 'unhealthy' },
          { nome: 'servico-confirmado', estado: 'running', saude: 'healthy' },
        ];
        dados.host.servicos = [
          { nome: 'tarefa-pontual.service', estado: 'inactive', subestado: 'dead' },
          { nome: 'falha-confirmada.service', estado: 'failed', subestado: 'failed' },
          { nome: 'timer-confirmado.timer', estado: 'active', subestado: 'waiting' },
        ];
      }
      return dados;
    };
    const aviso = document.createElement('span'); aviso.textContent = 'QA ISOLADO · sem produção';
    aviso.style.cssText = 'position:fixed;bottom:4px;right:4px;font:9px monospace;background:#071522;color:#a4dfec;z-index:99999;padding:4px;pointer-events:none'; document.body.append(aviso);
  });
  const atualizar = async (nome = 'atual', extras = {}) => {
    const antes = await page.evaluate(({ nome, extras }) => { Object.assign(window.cenarioMission32, { nome }, extras); return window.cenarioMission32.respostas; }, { nome, extras });
    await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await page.waitForFunction(antes => window.cenarioMission32.respostas > antes, antes);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const ler = () => page.locator('painel-aurora').evaluate(p => {
    const r = p.shadowRoot, tela = r.querySelector('.tela-visao'), core = tela?.querySelector('.core-orbita');
    return { operacao: tela?.dataset.operacao, texto: tela?.textContent, modo: core?.dataset.coreMode,
      renderer: core?.dataset.coreRenderer, apresentacao: core?.dataset.coreApresentacao,
      canvas: r.querySelectorAll('canvas').length, overflow: document.documentElement.scrollWidth > innerWidth };
  });
  await atualizar();
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.tela-visao').dataset.operacao === 'atual');
  verificar((await ler()).apresentacao === 'operacional', 'Mission Control usa apresentação operacional do núcleo compartilhado');
  verificar(!(await page.locator('.painel-core-central').innerText()).includes('DISPONÍVEL'), 'núcleo não mistura disponibilidade da sessão web com telemetria');
  verificar(!((await ler()).texto.includes('Aguardando link') || (await ler()).texto.includes('CORE LINK')), 'mensagens contraditórias de link removidas');
  for (const largura of [320, 390, 768, 1200, 1440, 1920]) {
    await page.setViewportSize({ width: largura, height: largura < 640 ? 844 : 672 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForFunction(() => {
      const c = document.querySelector('painel-aurora').shadowRoot.querySelector('.tela-visao .core-orbita');
      return c.dataset.coreRenderer === (innerWidth < 640 ? 'fallback' : 'webgl');
    });
    await page.waitForTimeout(850); // Mede composição após entrada GSAP, sem interferir no estado observado.
    const estado = await ler();
    verificar(!estado.overflow, `${largura}: sem overflow horizontal`);
    verificar(estado.canvas === (largura < 640 ? 0 : 1), `${largura}: uma cena desktop e fallback mobile`);
    verificar(await page.locator('.tela-visao .mission-computador').count() === 2, `${largura}: computadores consolidados sem monitor duplicado`);
    const cabecalho = await page.locator('.tela-visao .command-cabecalho').evaluate(e => {
      const a = e.querySelector('h2').getBoundingClientRect(), b = e.querySelector('.command-sincronizacao').getBoundingClientRect();
      return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    });
    verificar(!cabecalho, `${largura}: estado global não sobrepõe título`);
    const subsistemas = await page.locator('.mission-subsistemas').evaluate(e => {
      const r = e.getBoundingClientRect(), ultimo = e.lastElementChild.getBoundingClientRect(), estilo = getComputedStyle(e);
      return ultimo.bottom <= r.bottom + 1 || ['auto', 'scroll'].includes(estilo.overflowY);
    });
    verificar(subsistemas, `${largura}: subsistemas não ficam cortados sem rolagem`);
    if (largura === 768) {
      const computadores = await page.locator('.mission-computador').evaluateAll(itens => itens.every(e => e.getBoundingClientRect().top < innerHeight));
      verificar(computadores, '768: computadores aparecem antes da primeira dobra');
    }
    const simbolo = await page.locator('.tela-visao .core-marca').boundingBox();
    verificar(simbolo && simbolo.width >= (largura < 640 ? 60 : 100), `${largura}: símbolo oficial mantém presença`);
    const antes = await page.evaluate(() => window.medicaoMission32.desenhos);
    const quadros = await page.evaluate(() => new Promise(resolve => { const inicio = performance.now(); let frames = 0; function frame(agora) { frames++; if (agora - inicio >= 1000) resolve({ frames, intervalo: agora - inicio }); else requestAnimationFrame(frame); } requestAnimationFrame(frame); }));
    const atual = await page.evaluate(() => ({ ...window.medicaoMission32, recursos: window.lerRecursosMission32().filter(e => !e.perdido) }));
    medicoes.push({ largura, ...quadros, drawsNaJanela: atual.desenhos - antes, recursosAtivos: atual.recursos });
    await page.screenshot({ path: `output/playwright/luna-3_2-depois-${largura}.png` });
    await page.screenshot({ path: `output/playwright/luna-3_2-depois-completa-${largura}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1200, height: 672 });
  await page.evaluate(() => { scrollTo(0, 0); window.canvasMission32 = document.querySelector('painel-aurora').shadowRoot.querySelector('.tela-visao canvas'); });
  await atualizar('atual', { cpu: 68.2 });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('[data-host="homelab"] [data-metrica="cpu_pct"] strong').textContent.includes('68,2'));
  verificar(await page.locator('.tela-visao canvas').evaluate(e => e === window.canvasMission32), 'refresh preserva canvas da cena');
  const eventos = await page.evaluate(() => {
    const t = Date.now() / 1000 - 2;
    return [0, 1, 2].map(i => ({ tipo: 'captura_iniciada', origem: 'satelite', sequencia: i + 1, instante: t + i / 10 })).concat([{ tipo: 'ociosa', origem: 'satelite', sequencia: 4, instante: t + .4 }]);
  });
  await atualizar('atual', { eventos });
  verificar(await page.locator('.tela-visao .core-orbita').getAttribute('data-core-eventos-recebidos') === '1', 'primeira chegada real depois de baseline vazio reage uma única vez');
  await atualizar('atual');
  verificar(await page.locator('.tela-visao .core-orbita').getAttribute('data-core-eventos-recebidos') === '1', 'poll com os mesmos eventos não repete o pulso');
  const grupo = page.locator('[data-bloco="atividade"] details.evento-grupo').filter({ hasText: 'captura_iniciada' }).first();
  await grupo.waitFor(); await grupo.locator('summary').click();
  verificar(await grupo.locator('.evento-registros > li.mission-registro').count() === 3, 'agrupamento mantém os três registros originais');
  verificar((await grupo.locator('.evento-registros').innerText()).includes('captura_iniciada'), 'descrição humana preserva evento técnico no detalhe');
  verificar(!(await page.locator('.painel-core-central').innerText()).match(/OUVINDO|FALANDO|EXECUTANDO FERRAMENTA/), 'evento físico recebido não aciona estados da sessão web');
  await page.getByRole('heading', { name: 'Mission Control', level: 1, exact: true }).click();
  await atualizar('atual', { cpu: 21.7 });
  verificar(await grupo.evaluate(e => e.open), 'grupo expandido preservado após atualização');
  verificar(await page.evaluate(() => window.cenarioMission32.eventos.length) === 4, 'agregação visual não altera o histórico original');
  await grupo.locator('summary').click();
  await grupo.locator('summary').focus(); await grupo.locator('summary').press('Enter');
  verificar(await grupo.evaluate(e => e.open), 'detalhes podem ser expandidos por teclado');
  await grupo.locator('summary').press('Enter');
  await atualizar('servicos');
  verificar(await page.locator('[data-servico="tarefa-encerrada"]').getAttribute('data-tom') === 'neutro', 'container exited sem código é neutro');
  verificar(await page.locator('[data-servico="saude-em-falha"]').getAttribute('data-tom') === 'erro', 'unhealthy confirma falha de saúde');
  verificar(await page.locator('[data-servico="falha-confirmada.service"]').getAttribute('data-tom') === 'erro', 'failed do systemd confirma falha');
  verificar(await page.locator('[data-servico="tarefa-pontual.service"]').getAttribute('data-tom') === 'neutro', 'tarefa inativa não vira falha automaticamente');
  verificar((await ler()).operacao === 'atencao', 'falhas confirmadas refletem atenção global');
  await atualizar('antiga');
  verificar((await ler()).operacao === 'atencao', 'coleta antiga não recebe estado atual');
  verificar(await page.locator('[data-host="homelab"]').getAttribute('data-atualidade') === 'antigo', 'host antigo identificado pela coleta');
  verificar(await page.locator('[data-host="homelab"] [data-metrica="cpu_pct"] strong').innerText() === '—', 'dado antigo não é métrica atual nem zero');
  const naoConfiaveis = [...eventos, { tipo: 'audio_recebido', origem: 'assistente', sequencia: 5, instante: Date.now() / 1000 }];
  await atualizar('antiga', { eventos: naoConfiaveis });
  verificar(await page.locator('.tela-visao .core-orbita').getAttribute('data-core-eventos-recebidos') === '1', 'evento novo em coleta antiga é consumido sem sugerir atividade confirmada');
  await atualizar('atual');
  verificar(await page.locator('.tela-visao .core-orbita').getAttribute('data-core-eventos-recebidos') === '1', 'recuperação da mesma chave não reproduz evento já observado');
  await atualizar('pc-offline');
  verificar(await page.locator('[data-host="pc_principal"]').getAttribute('data-atualidade') !== 'online', 'PC offline não aparece online por conter métricas');
  verificar(await page.locator('[data-host="pc_principal"] [data-metrica="cpu_pct"] strong').innerText() === '—', 'métrica Windows antiga não parece atual');
  await atualizar('sem-medidas');
  verificar(await page.locator('[data-host="homelab"] [data-metrica="cpu_pct"] strong').innerText() === '—', 'medida ausente não é substituída por zero');
  await atualizar('atual', { cpu: 68.2 });
  await atualizar('falha');
  verificar((await ler()).operacao === 'atencao', 'falha de refresh fica explícita');
  verificar(await page.evaluate(() => window.cenarioMission32.cpu) === 68.2, 'falha não fabrica valor de métrica');
  await atualizar('atual');
  verificar((await ler()).operacao === 'atual', 'coleta volta ao estado atual após recuperação');
  await page.evaluate(() => { scrollTo(0, 0); window.ambienteLuna.desconectar(); });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.tela-visao').dataset.operacao === 'desconectado');
  verificar(await page.locator('.tela-visao').evaluate(e => !e.closest('[inert]')), 'desconexão permite ler a central');
  verificar((await ler()).modo === 'unavailable', 'desconexão não anima operação normal');
  await page.waitForTimeout(900);
  const parado = await page.evaluate(() => window.medicaoMission32.desenhos);
  await page.waitForTimeout(400);
  verificar(await page.evaluate(antes => window.medicaoMission32.desenhos - antes <= 16, parado), 'loop desconectado suspenso após transição');
  await page.screenshot({ path: 'output/playwright/luna-3_2-desconectada.png' });
  await page.evaluate(() => window.ambienteLuna.reconectar()); await atualizar('atual');
  verificar((await ler()).operacao === 'atual', 'reconexão recupera observação sem iniciar voz');
  verificar(!await page.evaluate(() => window.ambienteLuna.assinaturaLive()), 'nenhuma sessão de voz iniciada nos testes operacionais');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.tela-visao .core-orbita').dataset.coreRenderer === 'fallback');
  verificar((await ler()).canvas === 0, 'movimento reduzido libera a cena');
  await page.screenshot({ path: 'output/playwright/luna-3_2-reduzida.png' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.tela-visao .core-orbita').dataset.coreRenderer === 'webgl');
  for (const [largura, altura] of [[320, 480], [768, 480], [1440, 480], [844, 390]]) {
    await page.setViewportSize({ width: largura, height: altura });
    verificar(!(await ler()).overflow, `${largura}x${altura}: orientação/altura pequena sem overflow`);
    await page.locator('.tela-visao').getByRole('button').last().scrollIntoViewIfNeeded();
    verificar(await page.locator('.tela-visao').getByRole('button').last().isVisible(), `${largura}x${altura}: ações acessíveis por rolagem`);
  }
  await page.setViewportSize({ width: 1200, height: 672 });
  const ciclos = [];
  for (let indice = 0; indice < 3; indice++) {
    await page.getByRole('navigation').getByRole('button', { name: 'Infraestrutura', exact: true }).click();
    await page.waitForTimeout(700); // Permite a disposição assíncrona da raiz R3F; não altera estado de produto.
    verificar(await page.locator('canvas').count() === 0, `ciclo ${indice + 1}: sair libera canvas`);
    await page.getByRole('navigation').getByRole('button', { name: 'Mission Control', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.tela-visao .core-orbita').dataset.coreRenderer === 'webgl');
    await page.waitForTimeout(700);
    verificar(await page.locator('canvas').count() === 1, `ciclo ${indice + 1}: retornar monta um único canvas`);
    ciclos.push(await page.evaluate(() => window.lerRecursosMission32()));
  }
  verificar(ciclos.every(contextos => contextos.filter(c => !c.perdido).length === 1), 'ciclos mantêm apenas um contexto WebGL ativo');
  verificar(ciclos.every(contextos => { const ativo = contextos.find(c => !c.perdido); return ativo.buffers === ciclos[0].find(c => !c.perdido).buffers && ativo.programas === ciclos[0].find(c => !c.perdido).programas && ativo.texturas === ciclos[0].find(c => !c.perdido).texturas; }), 'recursos observados no contexto ativo permanecem estáveis nos ciclos');
  medicoes.push({ ciclos });
  verificar(await page.evaluate(() => window.ambienteLuna.chamadas.every(p => !p.acao || ['consultar', 'historico'].includes(p.acao))), 'verificações operacionais não enviam comandos de mutação');
  const contexto = await page.context().browser().newContext({ viewport: { width: 1200, height: 672 }, timezoneId: 'UTC' });
  const semWebGL = await contexto.newPage();
  try {
    semWebGL.on('pageerror', erro => erros.push(erro.message));
    await semWebGL.route('**/*', rota => new URL(rota.request().url()).origin === 'http://127.0.0.1:4184' ? rota.continue() : (externas.push('externa bloqueada'), rota.abort()));
    await semWebGL.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (tipo, ...args) { return tipo === 'webgl2' ? null : original.call(this, tipo, ...args); };
    });
    await semWebGL.goto('http://127.0.0.1:4184');
    await semWebGL.getByRole('heading', { name: 'Centro de comando do seu HomeLab.', exact: true }).waitFor();
    verificar(await semWebGL.locator('.tela-visao canvas').count() === 0, 'WebGL indisponível mantém fallback sem canvas');
    await semWebGL.evaluate(() => {
      const original = window.ambienteLuna.hass.callWS.bind(window.ambienteLuna.hass);
      window.ambienteLuna.hass.callWS = async pedido => {
        const dados = await original(pedido);
        if (pedido.type === 'aurora_conversa/plataforma' && pedido.acao === 'consultar') dados.eventos = [{ tipo: 'ociosa', origem: 'satelite', sequencia: 1, instante: '2026-10-24T15:00:00Z' }];
        return dados;
      };
    });
    await semWebGL.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await semWebGL.locator('[data-bloco="timeline"] time').first().waitFor();
    verificar((await semWebGL.locator('[data-bloco="timeline"] time').first().innerText()).includes('12:00'), 'horários mantêm America/Sao_Paulo mesmo no navegador UTC');
    await semWebGL.screenshot({ path: 'output/playwright/luna-3_2-sem-webgl.png' });
  } finally { await contexto.close(); }
  verificar(externas.length === 0, 'zero acesso externo ao fixture'); verificar(erros.length === 0, 'zero erros JavaScript');
  return { resultados, erros, externas, medicoes };
}
