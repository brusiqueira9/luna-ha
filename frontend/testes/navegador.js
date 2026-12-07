async (page) => {
  page.setDefaultTimeout(12000);
  const resultados = [], erros = [], externas = [];
  const verificar = (valor, nome) => { if (!valor) throw new Error(nome); resultados.push(nome); };
  page.on('pageerror', erro => erros.push(erro.message));
  await page.route('**/*', rota => { if (new URL(rota.request().url()).origin !== 'http://127.0.0.1:4184') { externas.push(rota.request().url()); return rota.abort(); } return rota.continue(); });
  await page.setViewportSize({width:1440,height:1100});
  await page.goto('http://127.0.0.1:4184');
  await page.getByRole('heading',{name:'Centro de comando do seu HomeLab.'}).waitFor();
  const rotas = ['Mission Control','Luna AI','Infraestrutura','Serviços & Docker','Smart Home','Media Center','Automação & atividade'];
  for (const rota of rotas) {
    await page.getByRole('navigation').getByRole('button',{name:rota,exact:true}).click();
    await page.getByRole('heading',{name:rota,exact:true,level:1}).waitFor();
    verificar(await page.locator('painel-aurora').evaluate(painel => { const raiz=painel.shadowRoot; return raiz.querySelector('main').scrollWidth <= raiz.querySelector('main').clientWidth+1; }), `desktop sem overflow: ${rota}`);
    if (['Infraestrutura','Media Center','Luna AI','Automação & atividade'].includes(rota)) await page.screenshot({path:`output/playwright/luna-central-${rotas.indexOf(rota)}-desktop.png`,fullPage:true,animations:'disabled'});
  }
  await page.getByRole('navigation').getByRole('button',{name:'Media Center',exact:true}).click();
  await page.getByLabel('Título, idioma ou escolha').fill('Título local de teste');
  await page.getByRole('button',{name:'Pesquisar',exact:true}).click();
  await page.getByRole('heading',{name:'Título local de teste',exact:true}).waitFor();
  verificar(await page.evaluate(()=>window.ambienteLuna.chamadas.filter(p=>p.dados?.operacao==='executar').length)===0,'pesquisa não reproduz');
  await page.getByRole('button',{name:'Reproduzir na TV',exact:true}).click();
  await page.getByText('O teste não executa ações reais.').first().waitFor();
  verificar(await page.evaluate(()=>window.ambienteLuna.chamadas.filter(p=>p.dados?.operacao==='executar').length)===1,'reprodução explícita enviada uma vez ao dublê');
  await page.getByRole('button',{name:'Consultar últimos registros',exact:true}).click();
  await page.getByRole('heading',{name:'Título local de teste',exact:true}).waitFor();
  resultados.push('últimos registros reais do contrato renderizados');
  await page.getByRole('navigation').getByRole('button',{name:'Automação & atividade',exact:true}).click();
  await page.getByText('Adicionar à agenda',{exact:true}).click();
  await page.getByLabel('O que você quer lembrar?').fill('Rascunho persistente');
  await page.getByRole('heading',{name:'Agenda da Luna'}).click();
  await page.getByRole('button',{name:'Atualizar',exact:true}).click();
  verificar(await page.getByLabel('O que você quer lembrar?').inputValue()==='Rascunho persistente','rascunho preservado após atualizar');
  await page.getByRole('navigation').getByRole('button',{name:'Infraestrutura',exact:true}).click();
  await page.getByRole('button',{name:'PC Principal Windows',exact:true}).click();
  await page.getByRole('button',{name:'Testar confirmação',exact:true}).click();
  await page.getByRole('dialog').waitFor();
  await page.getByLabel('Digite a frase para confirmar').fill('CONFIRMAR TESTE');
  await page.getByRole('button',{name:'Confirmar operação',exact:true}).click();
  await page.getByText('Confirmação simulada. Nenhum desligamento agendado.',{exact:true}).waitFor();
  resultados.push('energia simulada nunca rotulada como agendada');
  await page.evaluate(()=>window.ambienteLuna.desconectar());
  verificar(await page.locator('painel-aurora').evaluate(p=>p.shadowRoot.querySelector('.corpo-tela').inert),'desconexão bloqueia controles');
  await page.evaluate(()=>window.ambienteLuna.reconectar());
  await page.getByRole('button',{name:'Atualizar',exact:true}).click();
  await page.getByRole('navigation').getByRole('button',{name:'Mission Control',exact:true}).click();
  for (const largura of [390,320]) {
    await page.setViewportSize({width:largura,height:844});
    await page.getByRole('button',{name:'Abrir navegação',exact:true}).click();
    await page.getByRole('navigation').getByRole('button',{name:'Mission Control',exact:true}).click();
    await page.screenshot({path:`output/playwright/luna-central-mobile-${largura}.png`,fullPage:true,animations:'disabled'});
    for (const rota of rotas) {
      await page.getByRole('button',{name:'Abrir navegação',exact:true}).click();
      await page.getByRole('navigation').getByRole('button',{name:rota,exact:true}).click();
      verificar(await page.locator('painel-aurora').evaluate(painel=>{const main=painel.shadowRoot.querySelector('main');return main.scrollWidth<=main.clientWidth+1;}),`mobile ${largura} sem overflow: ${rota}`);
      if(largura===390) await page.screenshot({path:`output/playwright/luna-central-${rotas.indexOf(rota)}-mobile.png`,fullPage:true,animations:'disabled'});
    }
  }
  verificar(externas.length===0,'nenhuma conexão externa ao ambiente isolado');
  verificar(erros.length===0,'nenhum erro JavaScript');
  return {resultados,erros,externas};
}
