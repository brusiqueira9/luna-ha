async (page) => {
  // QA exclusivamente isolado: sinal senoidal conhecido substitui o microfone físico.
  const resultados = [], erros = [], externas = [];
  const verificar = (valor, nome) => { if (!valor) throw new Error(nome); resultados.push(nome); };
  page.on('pageerror', erro => erros.push(erro.message));
  await page.route('**/*', rota => {
    if (new URL(rota.request().url()).origin !== 'http://127.0.0.1:4184') { externas.push('requisição externa bloqueada'); return rota.abort(); }
    return rota.continue();
  });
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const selo = document.createElement('span'); selo.textContent = 'QA ISOLADO · Assistente exclusivo';
      selo.style.cssText = 'position:fixed;top:2px;right:2px;font:8px monospace;color:#9dd7bc;background:#030d1b;padding:2px 4px;z-index:9999;pointer-events:none'; document.body.append(selo);
    }, { once: true });
    window.desenhosWebGLTeste = 0;
    for (const nome of ['drawElements', 'drawArrays']) {
      const original = WebGL2RenderingContext.prototype[nome];
      WebGL2RenderingContext.prototype[nome] = function (...argumentos) { window.desenhosWebGLTeste++; return original.apply(this, argumentos); };
    }
    navigator.mediaDevices.getUserMedia = async () => {
      const contexto = new AudioContext(), oscilador = contexto.createOscillator(), ganho = contexto.createGain();
      const destino = contexto.createMediaStreamDestination(); ganho.gain.value = .08;
      oscilador.connect(ganho); ganho.connect(destino); oscilador.start(); await contexto.resume();
      window.audioTesteIsolado = { contexto, oscilador, ganho };
      return destino.stream;
    };
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1200, height: 672 });
  await page.goto('http://127.0.0.1:4184');
  await page.getByRole('navigation').getByRole('button', { name: 'Luna AI', exact: true }).click();
  const ler = () => page.locator('painel-aurora').evaluate(p => {
    const r = p.shadowRoot;
    return { estado: r.querySelector('.assistente-sessao')?.dataset.estado,
      modo: r.querySelector('.assistente-core-orbita')?.dataset.coreMode,
      renderer: r.querySelector('.assistente-core-orbita')?.dataset.coreRenderer,
      microfone: r.querySelector('.assistente-audio>span')?.textContent,
      conexoes: r.querySelector('.assistente-conexoes')?.textContent,
      nivel: r.querySelector('.assistente-nivel-valor')?.style.transform,
      mensagens: [...r.querySelectorAll('.mensagem p')].map(e => e.textContent),
      overflow: document.documentElement.scrollWidth > innerWidth,
      sinal: r.querySelector('.assistente-audio .nota')?.textContent,
      eventos: r.querySelector('.assistente-trilha')?.textContent };
  });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-core-orbita')?.dataset.coreRenderer === 'webgl');
  verificar((await ler()).conexoes.includes('Configurado · sem sessão web'), 'configuração Assistente não implica sessão web');
  await page.waitForTimeout(750); // Observação da transição visual; não altera estado.
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-ociosa.png' });
  await page.locator('.assistente-core-orbita').screenshot({ path: 'output/playwright/luna-assistente-exclusivo-motion-a.png' });
  const desenhosOciosos = await page.evaluate(() => window.desenhosWebGLTeste);
  await page.waitForTimeout(500);
  verificar(await page.evaluate(inicial => window.desenhosWebGLTeste > inicial + 20, desenhosOciosos), 'renderização ambiental ativa medida por draw calls');
  await page.locator('.assistente-core-orbita').screenshot({ path: 'output/playwright/luna-assistente-exclusivo-motion-b.png' });
  await page.locator('.assistente-sessao').evaluate(e => { window.canvasLunaTeste = e.querySelector('canvas'); });
  await page.getByRole('textbox', { name: 'Mensagem para a Luna' }).fill('Consulta de teste isolado');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await page.waitForFunction(() => window.ambienteLuna.textoPendente());
  verificar((await ler()).estado === 'processando', 'espera de resposta Assistente texto representada como processamento');
  await page.evaluate(() => {
    window.ambienteLuna.responderTexto('Resposta do ambiente isolado.'); window.ambienteLuna.responderTexto('Resposta duplicada ignorada.');
  });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-sessao').dataset.estado === 'disponivel');
  verificar((await ler()).mensagens.length === 2, 'resposta Assistente texto não duplica mensagem');
  verificar(await page.evaluate(() => window.ambienteLuna.chamadas.filter(pedido => pedido.type.startsWith('assist_pipeline/')).length === 0), 'texto não consulta nem executa pipeline Assist');
  verificar((await ler()).conexoes.includes('sem sessão web'), 'resposta digitada não afirma conexão Voz em Tempo Real');
  verificar(await page.getByRole('textbox', { name: 'Mensagem para a Luna' }).getAttribute('maxlength') === '1000', 'compositor explicita limite de mil caracteres');
  await page.locator('.assistente-controles').getByRole('button', { name: 'Falar com a Luna', exact: true }).click();
  await page.waitForFunction(() => window.ambienteLuna.assinaturaLive());
  verificar((await ler()).estado === 'conectando', 'conectando antes da confirmação Live');
  await page.evaluate(() => window.ambienteLuna.emitirLive({ tipo: 'pronto' }));
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-sessao').dataset.estado === 'ouvindo');
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-nivel-valor').style.transform !== 'scaleX(0)');
  verificar((await ler()).microfone.includes('Ativo nesta aba'), 'captura confirmada marca microfone ativo');
  await page.waitForTimeout(750);
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-ouvindo.png' });
  await page.evaluate(() => {
    window.ambienteLuna.emitirLive({ tipo: 'transcricao', autor: 'usuario', texto: 'Consulta isolada de estado.' });
    window.ambienteLuna.emitirLive({ tipo: 'acao', estado: 'executando', nome: 'consultar_estados' });
    window.ambienteLuna.emitirLive({ tipo: 'turno_concluido' });
  });
  verificar((await ler()).estado === 'ferramenta', 'fim de turno não encerra ferramenta sem resultado');
  await page.waitForTimeout(750);
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-ferramenta.png' });
  await page.evaluate(() => {
    window.ambienteLuna.emitirLive({ tipo: 'acao', estado: 'concluida', nome: 'consultar_estados', resultado: { confirmado: false, resposta: 'Não foi possível confirmar no teste isolado.' } });
    window.ambienteLuna.emitirLive({ tipo: 'transcricao', autor: 'aurora', texto: 'Esta resposta pertence ao ambiente isolado.' });
    const pcm = new Int16Array(24000); for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin(i * .08) * 6000;
    const bytes = new Uint8Array(pcm.buffer); let binario = ''; for (const byte of bytes) binario += String.fromCharCode(byte);
    window.ambienteLuna.emitirLive({ tipo: 'audio', dados: btoa(binario), taxa: 24000 });
  });
  verificar((await ler()).estado === 'respondendo', 'resposta de áudio derivada de buffer recebido');
  verificar((await ler()).eventos.includes('RESULTADO RECEBIDO'), 'resultado não confirmado não vira sucesso');
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-respondendo.png' });
  verificar(await page.locator('.assistente-sessao').evaluate(e => window.canvasLunaTeste === e.querySelector('canvas')), 'canvas preservado através dos estados');
  await page.evaluate(() => window.ambienteLuna.desconectar());
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-sessao').dataset.estado === 'desconectada');
  verificar((await ler()).modo === 'unavailable', 'queda interrompe atividade do núcleo');
  verificar((await ler()).microfone.includes('Desligado'), 'queda libera microfone observado');
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-desconectada.png' });
  await page.locator('.assistente-core-orbita').screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desconectada-a.png' });
  const desenhosDesconectada = await page.evaluate(() => window.desenhosWebGLTeste);
  await page.waitForTimeout(500);
  verificar(await page.evaluate(inicial => window.desenhosWebGLTeste <= inicial + 10, desenhosDesconectada), 'desconexão suspende loop contínuo: no máximo um quadro de atualização');
  await page.locator('.assistente-core-orbita').screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desconectada-b.png' });
  await page.evaluate(() => { window.audioTesteIsolado.oscilador.stop(); void window.audioTesteIsolado.contexto.close(); window.ambienteLuna.reconectar(); });
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click();
  verificar((await ler()).estado === 'disponivel', 'reconexão retorna ociosa sem retomar microfone');
  verificar((await ler()).conexoes.includes('sem sessão web'), 'ponte ativa não finge sessão web reconectada');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-core-orbita').dataset.coreRenderer === 'fallback');
  verificar(await page.locator('.assistente-core-orbita canvas').count() === 0, 'preferência reduzida dinâmica libera canvas');
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-reduzido.png' });
  for (const largura of [390, 320]) {
    await page.setViewportSize({ width: largura, height: 844 });
    verificar(!(await ler()).overflow, `mobile ${largura} sem overflow`);
    const campo = await page.getByRole('textbox', { name: 'Mensagem para a Luna' }).boundingBox();
    verificar(campo.y + campo.height <= 844, `mobile ${largura} compositor na primeira dobra`);
    await page.screenshot({ path: `output/playwright/luna-assistente-exclusivo-mobile-${largura}.png` });
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1200, height: 672 });
  // Restaurar preferência monta novamente apenas quando explicitamente permitido.
  await page.getByRole('navigation').getByRole('button', { name: 'Central de Comando', exact: true }).click();
  await page.getByRole('navigation').getByRole('button', { name: 'Luna AI', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-core-orbita').dataset.coreRenderer === 'webgl');
  await page.locator('.assistente-core-orbita canvas').evaluate(canvas => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));
  verificar((await ler()).renderer === 'fallback', 'perda de contexto recupera fallback');
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-webgl-fallback.png' });
  await page.getByRole('navigation').getByRole('button', { name: 'Serviços & Docker', exact: true }).click();
  verificar(await page.locator('[data-categoria-servico="legado"]').getByRole('row', { name: /local_engine/ }).count() === 1, 'legado em execução continua visível no inventário real recebido');
  verificar(await page.locator('[data-categoria-servico="legado"]').getByRole('row', { name: /local_engine/ }).innerText().then(texto => texto.includes('Em execução')), 'categoria legado não afirma remoção nem oculta execução');
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-servicos-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  verificar(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'inventário agrupado mobile sem overflow da página');
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-servicos-mobile.png' });
  verificar(erros.length === 0, 'zero erros JavaScript'); verificar(externas.length === 0, 'zero acesso externo ao fixture');
  return { resultados, erros, externas };
}
