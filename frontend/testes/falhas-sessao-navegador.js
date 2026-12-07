async (page) => {
  const resultados = [], erros = [];
  const verificar = (valor, nome) => { if (!valor) throw new Error(nome); resultados.push(nome); };
  page.on('pageerror', erro => erros.push(erro.message));
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const selo = document.createElement('span'); selo.textContent = 'QA ISOLADO · Assistente exclusivo';
      selo.style.cssText = 'position:fixed;top:2px;right:2px;font:8px monospace;color:#9dd7bc;background:#030d1b;padding:2px 4px;z-index:9999;pointer-events:none'; document.body.append(selo);
    }, { once: true });
    if (location.search.includes('microfone-bloqueado')) {
      navigator.permissions.query = async () => ({ state: 'denied' });
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Negação do teste isolado', 'NotAllowedError'); };
    }
    if (location.search.includes('sem-webgl')) {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (tipo, ...parametros) { return tipo === 'webgl2' ? null : original.call(this, tipo, ...parametros); };
    }
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1200, height: 672 });
  await page.goto('http://127.0.0.1:4184/?microfone-bloqueado');
  await page.getByRole('navigation').getByRole('button', { name: 'Luna AI', exact: true }).click();
  await page.locator('.assistente-controles').getByRole('button', { name: 'Falar com a Luna', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-sessao').dataset.estado === 'erro');
  verificar(await page.locator('.assistente-audio').innerText().then(t => t.includes('Bloqueado no navegador')), 'microfone negado identificado sem nova permissão');
  verificar(await page.locator('.assistente-core-orbita').getAttribute('data-core-mode') === 'unavailable', 'erro bloqueia movimento operacional');
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-microfone-bloqueado.png' });
  await page.goto('http://127.0.0.1:4184/?sem-webgl');
  await page.getByRole('navigation').getByRole('button', { name: 'Luna AI', exact: true }).click();
  verificar(await page.locator('.assistente-core-orbita').getAttribute('data-core-renderer') === 'fallback', 'WebGL indisponível tem fallback honesto');
  verificar(await page.locator('.assistente-core-orbita canvas').count() === 0, 'fallback não mantém canvas WebGL');
  await page.screenshot({ path: 'output/playwright/luna-assistente-exclusivo-desktop-sem-webgl.png' });
  await page.goto('http://127.0.0.1:4184/');
  await page.getByRole('navigation').getByRole('button', { name: 'Luna AI', exact: true }).click();
  await page.getByRole('textbox', { name: 'Mensagem para a Luna' }).fill('Mensagem privada do teste');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await page.waitForFunction(() => window.ambienteLuna.textoPendente());
  await page.evaluate(() => {
    window.ambienteLuna.responderTexto('Resposta privada do teste');
  });
  await page.evaluate(() => {
    const hass = window.ambienteLuna.hass, anterior = hass.connection;
    const nova = new EventTarget(); Object.assign(nova, { connected: true, socket: { readyState: 1, bufferedAmount: 0 }, subscribeMessage: anterior.subscribeMessage });
    hass.connection = nova; document.querySelector('painel-aurora').hass = { ...hass };
  });
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-core-orbita')?.dataset.coreRenderer === 'webgl');
  verificar(await page.locator('.mensagem').count() === 0, 'troca de conexão limpa conversa privada');
  verificar(await page.locator('.assistente-core-orbita canvas').count() === 1, 'troca de conexão recupera palco com um canvas');
  await page.getByRole('textbox', { name: 'Mensagem para a Luna' }).focus();
  verificar(await page.getByRole('textbox', { name: 'Mensagem para a Luna' }).evaluate(e => e.getRootNode().activeElement === e), 'compositor acessível por foco');
  for (let i = 0; i < 3; i++) {
    await page.getByRole('navigation').getByRole('button', { name: 'Infraestrutura', exact: true }).click();
    verificar(await page.locator('canvas').count() === 0, `saída ${i + 1} libera canvas`);
    await page.getByRole('navigation').getByRole('button', { name: 'Luna AI', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-core-orbita')?.dataset.coreRenderer === 'webgl');
    verificar(await page.locator('canvas').count() === 1, `retorno ${i + 1} mantém somente um canvas`);
  }
  await page.locator('painel-aurora').evaluate(p => { window.painelTesteRemovido = p; p.remove(); });
  await page.evaluate(() => document.body.prepend(window.painelTesteRemovido));
  await page.waitForFunction(() => document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-sessao'));
  verificar(await page.locator('.mensagem').count() === 0, 'desmontar libera histórico da instância');
  verificar(erros.length === 0, 'falhas e recuperação sem erros JavaScript');
  return { resultados, erros };
}
