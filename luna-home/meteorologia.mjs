// Previsões Open-Meteo: conexão HA compartilhada e complemento público sem persistência.
const CACHE_MS = 30 * 60 * 1000;
const LIMITE_MS = 15000;
const FUSO = 'America/Sao_Paulo';
const fontes = new WeakMap();
const escapar = valor => String(valor ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const finito = valor => typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
const faixa = (valor, minimo, maximo = Infinity) => finito(valor) !== null && valor >= minimo && valor <= maximo ? valor : null;
const instante = valor => typeof valor === 'number' ? faixa(valor, 1) : typeof valor === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(valor) ? faixa(Date.parse(valor) / 1000, 1) : null;
const dataLocal = valor => new Intl.DateTimeFormat('en-CA', {timeZone:FUSO, year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(valor * 1000));
const formatar = (valor, unidade = '', casas = 0) => finito(valor) === null ? '—' : `${valor.toLocaleString('pt-BR',{maximumFractionDigits:casas})}${unidade ? ` ${unidade}` : ''}`;
const hora = valor => finito(valor)===null?'—':new Intl.DateTimeFormat('pt-BR',{timeZone:FUSO,hour:'2-digit',minute:'2-digit'}).format(new Date(valor * 1000));
const dia = valor => new Intl.DateTimeFormat('pt-BR',{timeZone:FUSO,weekday:'short',day:'2-digit',month:'2-digit'}).format(new Date(valor * 1000));

export function condicaoClima(codigo) {
  if(codigo === 0) return 'Céu limpo';
  if([1,2].includes(codigo)) return 'Parcialmente nublado';
  if(codigo === 3) return 'Nublado';
  if([45,48].includes(codigo)) return 'Nevoeiro';
  if([51,53,55,56,57].includes(codigo)) return 'Garoa';
  if([61,63,65,66,67,80,81,82].includes(codigo)) return 'Chuva';
  if([71,73,75,77,85,86].includes(codigo)) return 'Neve';
  if([95,96,99].includes(codigo)) return 'Trovoadas';
  return 'Condição não informada';
}
const nomesHA = {sunny:'Céu limpo','clear-night':'Céu limpo à noite',partlycloudy:'Parcialmente nublado',cloudy:'Nublado',fog:'Nevoeiro',rainy:'Chuva',pouring:'Chuva forte',lightning:'Trovoadas','lightning-rainy':'Chuva com trovoadas',snowy:'Neve','snowy-rainy':'Chuva e neve',windy:'Vento','windy-variant':'Vento e nuvens',hail:'Granizo',exceptional:'Condição excepcional'};
const temperatura = (valor, unidade) => finito(valor) === null ? null : unidade === '°C' ? valor : unidade === '°F' ? (valor-32)*5/9 : unidade === 'K' ? valor-273.15 : null;
const vento = (valor, unidade) => faixa(valor,0) === null ? null : unidade === 'km/h' ? valor : unidade === 'm/s' ? valor*3.6 : unidade === 'mph' ? valor*1.609344 : unidade === 'kn' ? valor*1.852 : null;
const chuva = (valor, unidade) => faixa(valor,0) === null ? null : unidade === 'mm' ? valor : unidade === 'in' ? valor*25.4 : null;

export function normalizarHorasHA(previsoes, atributos = {}) {
  if(!Array.isArray(previsoes)) return [];
  const vistos = new Set();
  return previsoes.slice(0,240).flatMap(item => {
    const tempo = instante(item?.datetime);
    if(tempo === null || vistos.has(tempo)) return [];
    vistos.add(tempo);
    return [{instante:tempo,temperatura:temperatura(item.temperature,atributos.temperature_unit),aparente:temperatura(item.apparent_temperature,atributos.temperature_unit),umidade:faixa(item.humidity,0,100),vento:vento(item.wind_speed,atributos.wind_speed_unit),precipitacao:chuva(item.precipitation,atributos.precipitation_unit),probabilidade:faixa(item.precipitation_probability,0,100),condicao:nomesHA[item.condition] || 'Condição não informada'}];
  }).sort((a,b)=>a.instante-b.instante);
}

export function normalizarComplemento(resposta, agora = Date.now()) {
  if(!resposta || resposta.timezone !== FUSO || !Array.isArray(resposta.daily?.time) || !Array.isArray(resposta.hourly?.time)) throw new Error('Resposta meteorológica incompatível.');
  const atual = resposta.current || {}, ua = resposta.current_units || {}, uh = resposta.hourly_units || {}, ud = resposta.daily_units || {};
  const ler = (grupo,campo,i,unidades,unidade,validar=finito) => unidades[campo] === unidade && Array.isArray(grupo[campo]) ? validar(grupo[campo][i]) : null;
  const prob = valor => faixa(valor,0,100), positiva = valor => faixa(valor,0);
  const horas = resposta.hourly.time.slice(0,192).flatMap((tempo,i)=>instante(tempo) === null ? [] : [{instante:tempo,probabilidade:ler(resposta.hourly,'precipitation_probability',i,uh,'%',prob)}]);
  const dias = resposta.daily.time.slice(0,7).flatMap((tempo,i)=>instante(tempo) === null ? [] : [{instante:tempo,data:dataLocal(tempo),maxima:ler(resposta.daily,'temperature_2m_max',i,ud,'°C'),minima:ler(resposta.daily,'temperature_2m_min',i,ud,'°C'),precipitacao:ler(resposta.daily,'precipitation_sum',i,ud,'mm',positiva),probabilidade:ler(resposta.daily,'precipitation_probability_max',i,ud,'%',prob),condicao:condicaoClima(ler(resposta.daily,'weather_code',i,ud,'wmo code')),nascer:ud.sunrise === 'unixtime' ? instante(resposta.daily.sunrise?.[i]) : null,por:ud.sunset === 'unixtime' ? instante(resposta.daily.sunset?.[i]) : null}]);
  if(!dias.length || !horas.length) throw new Error('Previsão meteorológica vazia.');
  return {atualizadoEm:agora/1000,origem:'Open-Meteo',fuso:FUSO,atual:{instante:instante(atual.time),aparente:ua.apparent_temperature === '°C' ? finito(atual.apparent_temperature) : null,umidade:ua.relative_humidity_2m === '%' ? prob(atual.relative_humidity_2m) : null,precipitacao:ua.precipitation === 'mm' ? positiva(atual.precipitation) : null},horas,dias};
}

export class FonteClima {
  constructor(hass) {
    this.hass=hass; this.conexao=hass.connection; this.ouvintes=new Set(); this.complemento=null; this.horasHA=[]; this.erro=null; this.erroPrevisao=null;this.assinaturaPendente=false;this.ultimaAssinatura=null;this.geracao=0; this.ultimaTentativa=null;
    this.aoVisivel=()=>{if(!globalThis.document?.hidden)this.pulsar();};
    this.aoDesconectar=()=>{this.pararPedido();this.limparPrevisao();this.erro='Home Assistant desconectado. Aguardando reconexão.';this.emitir();};
    this.aoReconectar=()=>{this.erro=null;this.ultimaTentativa=null;this.assinarPrevisao();this.pulsar();};
  }
  atualizarHass(hass) {this.hass=hass;}
  assinar(ouvinte) {
    this.ouvintes.add(ouvinte);
    if(this.ouvintes.size === 1) {
      this.timer=setInterval(()=>this.pulsar(),60000);
      globalThis.document?.addEventListener('visibilitychange',this.aoVisivel);
      this.conexao.addEventListener?.('disconnected',this.aoDesconectar);
      this.conexao.addEventListener?.('ready',this.aoReconectar);
      this.assinarPrevisao(); this.pulsar();
    }
    ouvinte(this.dados(),this.erro||this.erroPrevisao);
    let ativa=true;
    return ()=>{
      if(!ativa)return; ativa=false; this.ouvintes.delete(ouvinte);
      if(this.ouvintes.size)return;
      clearInterval(this.timer);this.timer=null;this.pararPedido();this.limparPrevisao();
      globalThis.document?.removeEventListener('visibilitychange',this.aoVisivel);
      this.conexao.removeEventListener?.('disconnected',this.aoDesconectar);
      this.conexao.removeEventListener?.('ready',this.aoReconectar);
    };
  }
  pararPedido(){this.geracao++;this.controlador?.abort();this.controlador=null;clearTimeout(this.limite);this.limite=null;this.pendente=null;}
  limparPrevisao(){this.versaoPrevisao=(this.versaoPrevisao || 0)+1;this.desassinarPrevisao?.();this.desassinarPrevisao=null;this.horasHA=[];this.assinaturaPendente=false;}
  async assinarPrevisao() {
    if(this.assinaturaPendente)return;
    this.limparPrevisao();
    if(!this.ouvintes.size || this.conexao.connected === false || !this.conexao.subscribeMessage)return;
    this.assinaturaPendente=true;this.ultimaAssinatura=Date.now();
    const versao=this.versaoPrevisao;
    try {
      const remover=await this.conexao.subscribeMessage(evento=>{
        if(versao !== this.versaoPrevisao || !this.ouvintes.size)return;
        this.horasHA=normalizarHorasHA(evento.forecast,this.hass.states?.['weather.casa']?.attributes);this.emitir();
      },{type:'weather/subscribe_forecast',entity_id:'weather.casa',forecast_type:'hourly'});
      if(versao !== this.versaoPrevisao || !this.ouvintes.size)remover();else{this.desassinarPrevisao=remover;this.erroPrevisao=null;}
    } catch {if(versao === this.versaoPrevisao && this.ouvintes.size)this.erroPrevisao='Previsão horária do Home Assistant indisponível. Nova tentativa em um minuto.';}
    finally{if(versao===this.versaoPrevisao){this.assinaturaPendente=false;this.emitir();}}
  }
  dados() {
    if(this.conexao.connected === false)return null;
    const estado=this.hass.states?.['weather.casa'];
    const atributos=estado?.attributes || {}, valido=estado && !['unknown','unavailable'].includes(estado.state);
    if(!this.complemento&&!valido)return null;
    const complemento=this.complemento||{atualizadoEm:Date.parse(estado.last_updated)/1000,atual:{},dias:[],horas:[]};
    const chances=new Map(complemento.horas.map(item=>[item.instante,item.probabilidade]));
    return {...complemento,desatualizado:!this.complemento||Date.now()/1000-complemento.atualizadoEm > CACHE_MS/1000,atual:{...complemento.atual,temperatura:valido ? temperatura(atributos.temperature,atributos.temperature_unit) : null,vento:valido ? vento(atributos.wind_speed,atributos.wind_speed_unit) : null,condicao:valido ? nomesHA[estado.state] || 'Condição não informada' : 'Condição indisponível'},horas:this.horasHA.map(item=>({...item,probabilidade:item.probabilidade ?? chances.get(item.instante) ?? null}))};
  }
  emitir(){const dados=this.dados();for(const ouvinte of this.ouvintes)ouvinte(dados,this.erro||this.erroPrevisao);}
  async pulsar() {
    if(!this.ouvintes.size || globalThis.document?.hidden || this.conexao.connected === false)return;
    const agora=Date.now();
    if(!this.desassinarPrevisao&&!this.assinaturaPendente&&(this.ultimaAssinatura===null||agora-this.ultimaAssinatura>=60000))this.assinarPrevisao();
    this.emitir();
    if(this.pendente || (this.complemento && agora/1000-this.complemento.atualizadoEm < CACHE_MS/1000) || (this.ultimaTentativa !== null && agora-this.ultimaTentativa < 60000))return;
    const latitude=finito(this.hass.config?.latitude),longitude=finito(this.hass.config?.longitude);
    if(latitude === null || longitude === null || Math.abs(latitude)>90 || Math.abs(longitude)>180){this.erro='Localização da casa não configurada no Home Assistant.';this.emitir();return;}
    this.ultimaTentativa=agora;
    const geracao=this.geracao,controlador=new AbortController();this.controlador=controlador;
    const parametros=new URLSearchParams({latitude:String(latitude),longitude:String(longitude),timezone:FUSO,timeformat:'unixtime',forecast_days:'7',temperature_unit:'celsius',wind_speed_unit:'kmh',precipitation_unit:'mm',current:'apparent_temperature,relative_humidity_2m,precipitation',hourly:'precipitation_probability',daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,sunrise,sunset'});
    // A altitude zero do HA não é substituída; o provedor usa seu relevo para as previsões.
    const pedido=(async()=>{
      let rejeitarPrazo;
      const prazo=new Promise((_,recusar)=>{rejeitarPrazo=recusar;});
      this.limite=setTimeout(()=>{controlador.abort();rejeitarPrazo(new Error('Prazo meteorológico excedido.'));},LIMITE_MS);
      try {
        const operacao=(async()=>{
          const resposta=await fetch(`https://api.open-meteo.com/v1/forecast?${parametros}`,{signal:controlador.signal,credentials:'omit',referrerPolicy:'no-referrer'});
          if(!resposta.ok)throw new Error('Provedor meteorológico indisponível.');
          return normalizarComplemento(await resposta.json());
        })();
        const dados=await Promise.race([operacao,prazo]);
        if(geracao !== this.geracao || !this.ouvintes.size)return;
        this.complemento=dados;this.erro=null;
      } catch {
        if(geracao !== this.geracao || !this.ouvintes.size)return;
        this.erro='Não foi possível atualizar a previsão. Nova tentativa automática em um minuto.';
      } finally {
        if(geracao === this.geracao){clearTimeout(this.limite);this.limite=null;this.controlador=null;this.pendente=null;this.emitir();}
      }
    })();
    this.pendente=pedido;
    return pedido;
  }
}

export function fonteClimaDaConexao(hass) {
  if(!hass?.connection || typeof hass.connection !== 'object')throw new Error('Conexão Home Assistant necessária.');
  if(!fontes.has(hass.connection))fontes.set(hass.connection,new FonteClima(hass));
  const fonte=fontes.get(hass.connection);fonte.atualizarHass(hass);return fonte;
}

const simbolo = condicao => `<ha-icon icon="mdi:${/trovoad/i.test(condicao)?'weather-lightning-rainy':/chuva|garoa/i.test(condicao)?'weather-rainy':/parcialmente/i.test(condicao)?'weather-partly-cloudy':/nevoeiro/i.test(condicao)?'weather-fog':/noite/i.test(condicao)?'weather-night':/limpo/i.test(condicao)?'weather-sunny':'weather-cloudy'}" aria-hidden="true"></ha-icon>`;
const medida = (rotulo,valor,unidade,casas=0) => `<div class="clima-medida"><span>${rotulo}</span><strong>${formatar(valor,unidade,casas)}</strong></div>`;
const erroClima = erro => erro ? `<p class="clima-aviso" role="status">${escapar(erro)}</p>` : '';
const origem = dados => `<p class="clima-origem">Previsão por modelos · <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a><br>Consultada às ${hora(dados.atualizadoEm)} · horário de Brasília${dados.desatualizado?' · atualização pendente':''}</p>`;
const horasFuturas = dados => dados.horas.filter(item=>item.instante >= Date.now()/1000).slice(0,48);
const faixaHoras = (horas,limite=6) => `<div class="clima-horas" tabindex="0" role="region" aria-label="Previsão por hora, role horizontalmente">${horas.slice(0,limite).map(item=>`<div class="clima-hora"><time datetime="${new Date(item.instante*1000).toISOString()}">${hora(item.instante)}</time>${simbolo(item.condicao)}<strong>${formatar(item.temperatura,'°C')}</strong><span>${formatar(item.probabilidade,'%')} chuva</span></div>`).join('') || '<p>Previsão horária indisponível no Home Assistant.</p>'}</div>`;

export function graficoClima(horas,campo,rotulo,unidade) {
  if(!horas.length)return `<p class="clima-vazio">${rotulo}: aguardando previsão horária.</p>`;
  const valores=horas.map(item=>finito(item[campo])).filter(valor=>valor !== null);
  if(!valores.length)return `<p class="clima-vazio">${rotulo}: sem valores disponíveis.</p>`;
  const base=campo === 'precipitacao' ? 0 : Math.floor(Math.min(...valores)-1), topo=Math.max(base+1,Math.ceil(Math.max(...valores)+1));
  const primeiro=horas[0].instante,intervalo=Math.max(3600,horas.at(-1).instante-primeiro);
  const x=i=>48+(horas[i].instante-primeiro)/intervalo*656, y=valor=>164-(valor-base)/(topo-base)*136;
  const segmentos=[];let trecho=[];
  horas.forEach((item,i)=>{
    const valor=finito(item[campo]);
    // Lacunas de dados ou de tempo não recebem uma linha interpolada fictícia.
    if(valor === null || (i && item.instante-horas[i-1].instante>5400)){if(trecho.length)segmentos.push(trecho);trecho=[];}
    if(valor !== null)trecho.push(`${x(i).toFixed(1)},${y(valor).toFixed(1)}`);
  });if(trecho.length)segmentos.push(trecho);
  const marcas=[0,Math.floor((horas.length-1)/2),horas.length-1].filter((v,i,a)=>a.indexOf(v)===i);
  const desenho=campo === 'precipitacao' ? horas.map((item,i)=>finito(item[campo]) === null ? '' : `<rect x="${(x(i)-Math.min(8,260/horas.length)).toFixed(1)}" y="${y(item[campo]).toFixed(1)}" width="${Math.min(16,520/horas.length).toFixed(1)}" height="${(164-y(item[campo])).toFixed(1)}" rx="2"><title>${dia(item.instante)} ${hora(item.instante)}: ${formatar(item[campo],unidade,1)}</title></rect>`).join('') : segmentos.map(pontos=>pontos.length===1 ? `<circle cx="${pontos[0].split(',')[0]}" cy="${pontos[0].split(',')[1]}" r="3"/>` : `<polyline points="${pontos.join(' ')}"/>`).join('');
  return `<figure class="clima-grafico"><figcaption>${rotulo} <span>${unidade}</span></figcaption><svg viewBox="0 0 740 206" role="img" aria-label="${rotulo}, previsão para ${horas.length} horários. Lacunas indicam dados ausentes."><title>${rotulo} prevista em ${unidade}</title><g class="clima-eixos"><path d="M48 28V164H704"/><text x="5" y="32">${formatar(topo,'',1)}</text><text x="5" y="166">${formatar(base,'',1)}</text>${marcas.map(i=>`<text x="${x(i)}" y="190" text-anchor="${i===0?'start':i===horas.length-1?'end':'middle'}">${dia(horas[i].instante)} ${hora(horas[i].instante)}</text>`).join('')}</g><g class="clima-traco ${campo==='precipitacao'?'clima-chuva':''}">${desenho}</g></svg><details><summary>Ver valores de ${rotulo.toLowerCase()}</summary><div class="clima-tabela-rolagem" tabindex="0" role="region" aria-label="Valores da previsão"><table><thead><tr><th scope="col">Horário</th><th scope="col">${rotulo} (${unidade})</th></tr></thead><tbody>${horas.map(item=>`<tr><th scope="row">${dia(item.instante)} ${hora(item.instante)}</th><td>${formatar(item[campo],unidade,1)}</td></tr>`).join('')}</tbody></table></div></details></figure>`;
}

export function desenharClima(modo,dados,erro) {
  if(!['clima_resumo','clima_detalhes','clima_graficos'].includes(modo))throw new Error('Modo de clima inválido.');
  if(!dados)return `<section class="clima"><h2>Clima em Santana da Vargem</h2><p>${erro?'Previsão indisponível.':'Consultando a previsão…'}</p>${erroClima(erro)}</section>`;
  const atual=dados.atual,hoje=dados.dias.find(item=>item.data===dataLocal(Date.now()/1000)),horas=horasFuturas(dados);
  const aviso=erroClima(erro || (dados.desatualizado?'Previsão anterior · aguardando atualização.':null));
  if(modo === 'clima_resumo')return `<section class="clima clima-resumo"><div class="clima-cabecalho"><h2>Santana da Vargem</h2><span>Minas Gerais</span></div><div class="clima-agora"><div><span class="clima-temperatura">${formatar(atual.temperatura,'°')}</span><p>${escapar(atual.condicao)}</p></div>${simbolo(atual.condicao)}</div><p class="clima-aparente">Sensação prevista pelo modelo: ${formatar(atual.aparente,'°C')}<br>Máx. ${formatar(hoje?.maxima,'°C')} · mín. ${formatar(hoje?.minima,'°C')}</p><div class="clima-medidas">${medida('Chance de chuva hoje',hoje?.probabilidade,'%')}${medida('Umidade prevista',atual.umidade,'%')}${medida('Vento previsto',atual.vento,'km/h',1)}</div>${faixaHoras(horas)}<a class="clima-link" href="/luna-home/clima">Explorar previsão <ha-icon icon="mdi:arrow-right" aria-hidden="true"></ha-icon></a>${aviso}${origem(dados)}</section>`;
  if(modo === 'clima_graficos')return `<section class="clima"><h2>As próximas ${horas.length || 48} horas</h2><p>Temperatura e precipitação previstas · horário de Brasília</p>${graficoClima(horas,'temperatura','Temperatura','°C')}${graficoClima(horas,'precipitacao','Precipitação por hora','mm')}${aviso}${origem(dados)}</section>`;
  const dias=dados.dias.map(item=>`<tr><th scope="row">${dia(item.instante)}<small>${simbolo(item.condicao)}${escapar(item.condicao)}</small></th><td>${formatar(item.minima,'°')} / ${formatar(item.maxima,'°')}<small>mín. / máx.</small></td><td>${formatar(item.probabilidade,'%')}<small>${formatar(item.precipitacao,'mm',1)}</small></td></tr>`).join('');
  return `<section class="clima"><h2>Os próximos sete dias</h2><p>Previsão diária · Santana da Vargem</p><table class="clima-dias"><thead><tr><th scope="col">Dia / condição</th><th scope="col">°C</th><th scope="col">Chuva</th></tr></thead><tbody>${dias}</tbody></table><h3>Hora a hora</h3>${faixaHoras(horas,24)}<div class="clima-sol">${medida('Nascer do sol',null,'').replace('<strong>—</strong>',`<strong>${hoje?.nascer?hora(hoje.nascer):'—'}</strong>`)}${medida('Pôr do sol',null,'').replace('<strong>—</strong>',`<strong>${hoje?.por?hora(hoje.por):'—'}</strong>`)}</div><p class="clima-origem">Acumulados previstos por dia local. Probabilidade máxima do dia não representa duração da chuva. Condições atuais são estimativas de modelo.</p>${aviso}${origem(dados)}</section>`;
}

export const ESTILOS_CLIMA = `
.clima table.clima-dias{white-space:normal;table-layout:fixed}.clima-dias th:first-child{width:43%}.clima table.clima-dias :is(th,td){padding:13px 8px;font-size:12.5px;vertical-align:top;overflow-wrap:anywhere}.clima-dias small{display:block;margin-top:6px;font-size:11.5px;font-weight:400;line-height:1.4;color:var(--secondary-text-color,#9ba5b8)}.clima-dias small ha-icon{--mdc-icon-size:17px;margin-right:4px;color:#38c3e3}
.clima-resumo .clima-temperatura{font-size:68px;font-weight:200;letter-spacing:-.04em}.clima-resumo .clima-agora{margin-top:16px;padding:18px 20px;border-radius:18px;background:#08090d}.clima-resumo .clima-agora p{font-size:15px;margin-top:6px;color:#f4f6fa}.clima-resumo .clima-agora>ha-icon{--mdc-icon-size:56px;color:#e5a540}.clima-resumo .clima-aparente{font-size:13.5px;line-height:1.55;margin-top:14px}.clima-resumo .clima-medidas{margin:16px 0;gap:10px}.clima-resumo .clima-medida{padding:12px 14px;border-radius:14px;background:#08090d}.clima-resumo .clima-medida strong{font-size:17px;white-space:nowrap;color:#f4f6fa}.clima-resumo .clima-medida>span{font-size:12px}.clima-resumo .clima-hora{gap:6px;flex-basis:74px;padding:10px 6px;border-radius:14px;background:#08090d}.clima-resumo .clima-hora strong{font-size:16px}.clima-resumo .clima-horas{padding:6px 0;margin-top:10px;gap:8px;border:0}.clima-resumo .clima-link{margin-top:14px;min-height:46px;padding:10px 18px;border-radius:14px;background:#1a1e2a;color:#f4f6fa;font-weight:600}.clima-resumo .clima-origem{margin-top:12px!important;font-size:11.5px!important}
.clima{min-width:0;color:var(--primary-text-color,#f4f6fa);font-variant-numeric:tabular-nums}.clima h2{font-size:20px;line-height:1.3;font-weight:650;letter-spacing:-.025em}.clima h3{font-size:17px;font-weight:600;margin:26px 0 12px}.clima p{line-height:1.65}.clima-cabecalho{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 18px}.clima-cabecalho>span,.clima-hora time,.clima-medida>span{color:var(--secondary-text-color,#9ba5b8);font-size:13px}.clima-agora{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-top:20px}.clima-temperatura{display:block;font-size:clamp(62px,7.5vw,86px);font-weight:200;line-height:1;letter-spacing:-.04em}.clima-agora>ha-icon{--mdc-icon-size:70px;color:#e5a540;flex:none}.clima-agora p{font-size:18px;margin-top:10px}.clima-aparente{font-size:14px;margin-top:16px}.clima-medidas{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:22px 0}.clima-medida{display:flex;flex-direction:column;gap:6px;min-width:0;padding:14px;border-radius:16px;background:#08090d}.clima-medida strong{font-size:20px;font-weight:600;line-height:1.3;letter-spacing:-.02em}.clima-horas{display:flex;gap:8px;overflow:auto;overscroll-behavior-inline:contain;scrollbar-width:thin;scrollbar-color:#222736 transparent;padding:8px 0;margin-top:12px}.clima-hora{display:flex;align-items:center;flex-direction:column;gap:8px;flex:1 0 82px;padding:12px 8px;border-radius:16px;background:#08090d}.clima-hora strong{font-size:18px;font-weight:600}.clima-hora>span{font-size:11px;white-space:nowrap;color:#38c3e3}.clima-hora ha-icon{color:#e5a540;--mdc-icon-size:24px}.clima-link{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:46px;margin-top:18px;color:#38c3e3;font-size:14px;text-decoration:none}.clima-link:hover{background:#222736}.clima-origem{font-size:12px!important;color:#687285;margin-top:16px!important}.clima-origem a{color:inherit;text-underline-offset:3px}.clima-aviso{color:#e5a540!important;font-size:13px!important;margin-top:14px!important}.clima-sol{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:20px}.clima-tabela-rolagem{max-width:100%;overflow:auto;scrollbar-width:thin;scrollbar-color:#222736 transparent}.clima table{width:100%;border-collapse:separate;border-spacing:0 6px;white-space:nowrap;font-size:13px;margin-top:14px}.clima th,.clima td{padding:12px 14px;text-align:left;background:#08090d;font-weight:400}.clima tr :first-child{border-radius:12px 0 0 12px}.clima tr :last-child{border-radius:0 12px 12px 0}.clima thead th{font-size:12px;color:#9ba5b8;background:transparent;padding-bottom:4px}.clima tbody th{font-weight:600;color:#f4f6fa}.clima td ha-icon{--mdc-icon-size:19px;color:#38c3e3;margin-right:5px}.clima-grafico{margin:22px 0 0;min-width:0;padding:18px;border-radius:18px;background:#08090d}.clima-grafico figcaption{font-size:15px;font-weight:600;margin-bottom:12px}.clima-grafico figcaption span{font-size:12px;margin-left:8px;color:#9ba5b8}.clima-grafico svg{width:100%;height:auto;display:block;overflow:visible}.clima-eixos path{stroke:#222736;fill:none}.clima-eixos text{fill:#9ba5b8;font-size:11px}.clima-traco polyline{fill:none;stroke:#38c3e3;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}.clima-traco circle{fill:#38c3e3}.clima-chuva rect{fill:#38c3e3;opacity:.75}.clima details{margin-top:10px;font-size:12px;color:#9ba5b8}.clima summary{cursor:pointer;padding:10px 0;min-height:44px}.clima :is(a,summary,[tabindex]):focus-visible{outline:3px solid #38c3e3;outline-offset:4px;border-radius:8px}.clima ::selection{background:#38c3e3;color:#08090d}.clima-vazio{font-size:13px}@media(max-width:480px){.clima h2{font-size:18px}.clima-medidas{gap:10px}.clima-medida strong{font-size:17px}.clima-medida>span{font-size:11.5px}.clima-agora>ha-icon{--mdc-icon-size:52px}.clima-temperatura{font-size:62px}.clima-hora{flex-basis:74px}.clima th,.clima td{padding:11px 9px}}@media(prefers-reduced-motion:reduce){.clima *{animation:none!important;transition:none!important}}@media(prefers-contrast:more){.clima{color:#fff}.clima-origem,.clima-hora time,.clima-medida>span{color:#eee}}
`;
