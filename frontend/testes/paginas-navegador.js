async(page)=>{
  page.setDefaultTimeout(10000);
  const resultados=[],falhas=[],erros=[],externas=[],interacoes={};
  const verificar=(valor,nome)=>{interacoes[nome]=!!valor;if(!valor)falhas.push({interacao:nome});};
  const aoErro=e=>erros.push(String(e));page.on('pageerror',aoErro);
  const bloquear=rota=>new URL(rota.request().url()).origin==='http://127.0.0.1:4184'?rota.continue():(externas.push(new URL(rota.request().url()).origin),rota.abort());
  await page.route('**/*',bloquear);
  const rotas=[['assistente','Luna AI'],['infraestrutura','Infraestrutura'],['servicos','Serviços & Docker'],['casa','Smart Home'],['midia','Media Center'],['atividade','Automação & atividade']];
  const painel=page.locator('painel-aurora');
  const navegar=async nome=>{
    const menu=painel.getByRole('button',{name:'Abrir navegação',exact:true});
    if(await menu.isVisible())await menu.click();
    await painel.getByRole('navigation',{name:'Navegação principal'}).getByRole('button',{name:nome,exact:true}).click();
    await page.waitForTimeout(220);
  };
  const medir=async(rota,largura)=>{
    const r=await painel.evaluate(p=>{
      const s=p.shadowRoot,main=s.querySelector('main'),app=s.querySelector('.aplicacao'),corpo=s.querySelector('.corpo-tela');
      const areas=[...corpo.querySelectorAll('.painel,.assistente-dialogo,.assistente-core-panel,.pagina-contexto')];
      const excesso=areas.filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&(b.left< -1||b.right>innerWidth+1);}).map(e=>({classe:e.className,x:e.getBoundingClientRect().x,direita:e.getBoundingClientRect().right}));
      const botao=s.querySelector('.barra-luna'),dock=botao?.getBoundingClientRect();
      return {documento:document.documentElement.scrollWidth,main:main.clientWidth,scrollMain:main.scrollWidth,excesso,dock:dock?{x:dock.x,direita:dock.right}:null,rota:app.dataset.rota,canvas:corpo.querySelectorAll('canvas').length};
    });
    if(r.documento>largura+1||r.scrollMain>r.main+1||r.excesso.length||r.dock?.x< -1||r.dock?.direita>largura+1)falhas.push({rota,largura,...r});
    resultados.push({rota,largura,...r});
  };
  try{
    await page.setViewportSize({width:1440,height:1000});await page.goto('http://127.0.0.1:4184');await painel.waitFor();
    for(const largura of [1440,1200,768,390,320]){
      await page.setViewportSize({width:largura,height:largura<600?844:1000});
      for(const [rota,nome]of rotas){
        await navegar(nome);await medir(rota,largura);
        await page.screenshot({path:`output/playwright/luna-paginas-isolado-${rota}-${largura}.png`});
      }
    }
    // Pontos de transição das regras legadas: medidas sem novas capturas.
    for(const largura of [640,641,760,761,900,901,1100,1101]){
      await page.setViewportSize({width:largura,height:800});
      for(const [rota,nome]of [rotas[0],rotas[3]]){await navegar(nome);await medir(rota,largura);}
    }
    await page.setViewportSize({width:1440,height:1000});
    await navegar('Media Center');
    await painel.getByLabel('Título, idioma ou escolha').fill('Título local de teste');
    await painel.getByRole('button',{name:'Pesquisar',exact:true}).click();
    await painel.getByRole('heading',{name:'Título local de teste',exact:true}).waitFor();
    verificar(await page.evaluate(()=>window.ambienteLuna.chamadas.filter(p=>p.dados?.operacao==='executar').length)===0,'pesquisa_sem_reproducao');
    await painel.getByRole('button',{name:'Reproduzir na TV',exact:true}).click();
    verificar(await page.evaluate(()=>window.ambienteLuna.chamadas.filter(p=>p.dados?.operacao==='executar').length)===1,'revisao_explicita_uma_vez_no_duble');
    await navegar('Smart Home');
    const antes=await page.evaluate(()=>window.ambienteLuna.chamadas.filter(p=>p.acao==='luz').length);
    await painel.getByLabel('Brilho · %').fill('72');await painel.getByLabel('Brilho · %').dispatchEvent('input');
    verificar(await page.evaluate(()=>window.ambienteLuna.chamadas.filter(p=>p.acao==='luz').length)===antes,'slider_nao_envia_comando');
    await painel.getByRole('button',{name:'Aplicar brilho',exact:true}).click();
    await page.waitForTimeout(100);
    verificar(await page.evaluate(()=>window.ambienteLuna.chamadas.filter(p=>p.acao==='luz').length)===antes+1,'aplicar_brilho_envia_uma_vez_ao_duble');
    await navegar('Automação & atividade');
    await page.evaluate(()=>{
      const h=window.ambienteLuna.hass,original=h.callWS.bind(h);
      h.callWS=async pedido=>{const r=await original(pedido);if(pedido.type==='aurora_conversa/plataforma'&&pedido.acao==='consultar')r.eventos=Array.from({length:35},(_,i)=>({tipo:`Evento isolado ${i}`,origem:'Fixture',instante:Date.now()/1000-i*60}));return r;};
    });
    await painel.getByRole('button',{name:'Atualizar',exact:true}).click();await page.waitForTimeout(100);
    const lista=painel.locator('.lista-atividade');await lista.focus();await lista.evaluate(e=>e.scrollTop=200);
    const antesScroll=await lista.evaluate(e=>e.scrollTop);
    await painel.evaluate(async p=>p.cliente.atualizar());
    verificar(await lista.evaluate(e=>e.getRootNode().activeElement===e)&&await lista.evaluate(e=>e.scrollTop)===antesScroll,'cronologia_preserva_foco_e_scroll_no_polling');
    await painel.getByText('Adicionar à agenda',{exact:true}).click();
    await painel.getByLabel('O que você quer lembrar?').fill('Rascunho isolado');
    await painel.getByRole('button',{name:'Atualizar',exact:true}).click();
    verificar(await painel.getByLabel('O que você quer lembrar?').inputValue()==='Rascunho isolado','rascunho_preservado');
    await navegar('Luna AI');await painel.locator('.compositor textarea').fill('Mensagem isolada para verificar o layout.');
    await painel.getByRole('button',{name:'Enviar',exact:true}).click();
    await page.waitForFunction(()=>window.ambienteLuna.textoPendente());
    await page.evaluate(()=>window.ambienteLuna.responderTexto('Resposta longa exclusivamente isolada. '.repeat(60)));
    await painel.locator('.mensagem-luna').waitFor();
    for(const [width,height]of [[390,844],[320,480]]){
      await page.setViewportSize({width,height});await painel.locator('.compositor textarea').focus();await page.waitForTimeout(150);
      verificar(await painel.evaluate(p=>{
        const s=p.shadowRoot,a=s.querySelector('.transcricao').getBoundingClientRect(),b=s.querySelector('.compositor').getBoundingClientRect();return a.bottom<=b.top+1&&a.height>=100;
      }),`conversa_sem_sobreposicao_${width}x${height}`);
      await page.screenshot({path:`output/playwright/luna-paginas-isolado-conversa-${width}x${height}.png`});
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    verificar(await painel.locator('.assistente-controles button').first().evaluate(e=>getComputedStyle(e).transitionDuration)==='0s','movimento_reduzido');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>window.ambienteLuna.desconectar());
    await page.waitForFunction(()=>document.querySelector('painel-aurora').shadowRoot.querySelector('.assistente-estado').textContent==='Desconectada');
    verificar(await painel.locator('.assistente-estado').textContent()==='Desconectada','sessao_desconectada');
    return {ambiente:'isolado; dados sintéticos sinalizados; sem acesso a produção',resultados,interacoes,falhas,erros,externas};
  }catch(erro){erros.push(String(erro));return {ambiente:'isolado; dados sintéticos sinalizados',resultados,interacoes,falhas,erros,externas};}
  finally{page.off('pageerror',aoErro);await page.unroute('**/*',bloquear);}
}
