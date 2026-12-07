import {leituraAtual, numero, estadoContainer} from './fonte.mjs?v=20261027-22';

const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=v=>`<ha-icon icon="mdi:${v}" aria-hidden="true"></ha-icon>`;
const linha=(nome,valor,tom='')=>`<div class="extra-linha"><span>${e(nome)}</span><strong class="${tom}">${e(valor)}</strong></div>`;
const titulo=(nome,icone)=>`<div class="titulo">${icon(icone)}<h2>${nome}</h2></div>`;
const vivo=s=>!!s&&!['unavailable','unknown'].includes(s.state);
const hora=t=>typeof t==='number'&&Number.isFinite(t)?new Date(t*1000).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'Sem registro';
const servicos={homeassistant:'Home Assistant',n8n:'n8n',jellyfin:'Jellyfin',portainer:'Portainer','linux-voice-assistant':'Satélite Luna','jarvis-controller-staging':'Controlador de mídia',whisper:'Whisper',piper:'Piper'};
const nomesRotinas={'automation.aurora_controle_da_luz_do_quarto':'Luna · iluminação do quarto','automation.aurora_identidade_e_capacidades':'Luna · identidade e capacidades','automation.jarvis_pesquisar_filmes':'Luna · pesquisar filmes'};

export function graficoHistorico(amostras,campo,rotulo) {
  const fim=Date.now()/1000,inicio=fim-10800;
  const vistos=new Set();
  const serie=(amostras||[]).filter(a=>Number.isFinite(a.instante)&&a.instante>=inicio&&a.instante<=fim&&!vistos.has(a.instante)&&vistos.add(a.instante)).sort((a,b)=>a.instante-b.instante);
  const x=t=>40+(t-inicio)/10800*640,y=v=>150-v*1.3;
  const trechos=[];let trecho=[];
  serie.forEach((a,i)=>{
    const valido=typeof a[campo]==='number'&&Number.isFinite(a[campo])&&a[campo]>=0&&a[campo]<=100;
    if(!valido||(i&&a.instante-serie[i-1].instante>180)){if(trecho.length)trechos.push(trecho);trecho=[];}
    if(valido)trecho.push([x(a.instante),y(a[campo])]);
  });if(trecho.length)trechos.push(trecho);
  if(!trechos.length)return `<p>${rotulo}: sem amostras nas últimas três horas.</p>`;
  return `<figure class="extra-grafico"><figcaption>${rotulo} <span>0–100 %</span></figcaption><svg viewBox="0 0 710 190" role="img" aria-label="${rotulo}, médias registradas nas últimas três horas; lacunas sem amostras"><g class="extra-eixo"><path d="M40 20V150H680"/><text x="2" y="25">100</text><text x="15" y="152">0</text><text x="40" y="177">${hora(inicio)}</text><text x="680" y="177" text-anchor="end">${hora(fim)}</text></g>${trechos.map(t=>t.length===1?`<circle cx="${t[0][0]}" cy="${t[0][1]}" r="2"/>`:`<polyline points="${t.map(p=>p.join(',')).join(' ')}"/>`).join('')}</svg></figure>`;
}

export function desenharExtra(modo,dados,hass) {
  const h=dados?.host||{},atual=dados?.disponivel&&leituraAtual(h.coletado_em),estados=hass?.states||{};
  if(modo==='midia'){
    const box=estados['binary_sensor.tv_box_luna'],k=estados['media_player.192_168_3_212'],android=estados['media_player.tv_do_quarto_2'],cast=estados['media_player.tv_do_quarto'];
    const a=k?.attributes||{},ativo=vivo(k)&&['playing','paused','buffering'].includes(k.state);
    const traducao={playing:'Reproduzindo',paused:'Pausado',buffering:'Carregando',idle:'Nenhum player ativo',off:'Player desligado',standby:'Em espera'};
    return `${titulo('Entretenimento, conectado.','television-play')}<div class="extra-linhas">${linha('TV Box · rede',box?.state==='on'?'Respondendo ao ping':box?.state==='off'?'Sem resposta ao ping':'Sem leitura',box?.state==='on'?'normal':'atencao')}${linha('Kodi · integração',vivo(k)?'Conectado':k?'Sem comunicação':'Não configurado',vivo(k)?'normal':'atencao')}${linha('Player Kodi',vivo(k)?traducao[k.state]||k.state:'Sem leitura')}${linha('Volume Kodi',vivo(k)&&typeof a.volume_level==='number'?`${Math.round(a.volume_level*100)} %${a.is_volume_muted?' · mudo':''}`:'Não informado')}${linha('Android TV Remote',vivo(android)?'Conectado':'Sem comunicação',vivo(android)?'normal':'atencao')}${linha('Google Cast',vivo(cast)?'Conectado':'Sem comunicação',vivo(cast)?'normal':'atencao')}</div>${ativo&&a.media_title?`<p class="extra-midia">${icon('play-circle-outline')}${e(a.media_title)}</p>`:''}<p class="nota">Ping confirma acesso à rede. Kodi, controle remoto e Cast são conexões independentes. Volume do Kodi pode diferir do volume da TV.</p><a class="principal" href="/luna">${icon('movie-open-outline')}Filmes e séries na Luna${icon('arrow-top-right')}</a>`;
  }
  if(modo==='atividade'||modo==='rotinas'){
    const automacoes=(dados?.automacoes||[]).filter(a=>Number.isFinite(a.ultima_execucao)).map(a=>({instante:a.ultima_execucao,nome:nomesRotinas[a.id]||a.nome,origem:'Automação · última execução'}));
    const eventos=modo==='rotinas'?[]:(dados?.eventos||[]).filter(a=>Number.isFinite(a.instante)).map(a=>({instante:a.instante,nome:a.tipo,origem:a.origem||'Sistema'}));
    const itens=[...automacoes,...eventos].sort((a,b)=>b.instante-a.instante).slice(0,6);
    return `${titulo(modo==='rotinas'?'Últimas execuções':'A casa em atividade','timeline-clock-outline')}<div class="extra-atividade">${itens.map(a=>`<article><span class="extra-marcador"></span><div><strong>${e(a.nome)}</strong><small>${e(a.origem)}</small></div><time>${hora(a.instante)}</time></article>`).join('')||'<p>Nenhum evento recente disponível nesta fonte.</p>'}</div><p class="nota">${leituraAtual(dados?.consultado_em)?'Consulta atual':'Sem consulta atual'} · Último disparo não comprova conclusão da automação. Conversas não são exibidas.</p>`;
  }
  if(modo==='servicos_resumo'){
    const todos=h.containers||[],essenciais=todos.filter(c=>!['whisper','piper','aurora-satelite-fix-permissions-1'].includes(c.nome));
    const desenhar=lista=>lista.map(c=>{const s=estadoContainer(c,atual);return linha(servicos[c.nome]||c.nome,s.texto,s.tom);}).join('');
    return `${titulo('Serviços essenciais','cube-outline')}<div class="extra-linhas">${desenhar(essenciais)||'<p>Aguardando coleta.</p>'}</div><details><summary>Serviços de reserva</summary>${desenhar(todos.filter(c=>['whisper','piper'].includes(c.nome)))}<p class="nota">Componentes preservados em reserva. Assistente continua como único provedor da Luna.</p></details><p class="nota">${atual?'Coleta atual':'Sem coleta atual'} · Execução e healthcheck são estados diferentes.</p>`;
  }
  if(modo==='historico')return `${titulo('HomeLab ao longo do tempo','chart-timeline-variant')}<p>CPU e memória · últimas três horas</p>${dados?.historico?.erro?'<p class="atencao">Histórico indisponível. Nova consulta automática em cinco minutos.</p>':dados?.historico?graficoHistorico(dados.historico.amostras,'cpu_pct','CPU')+graficoHistorico(dados.historico.amostras,'ram_pct','Memória RAM'):'<p>Consultando amostras registradas…</p>'}<p class="nota">Médias agregadas pelo Luna Host. Intervalos sem amostras permanecem vazios. Atualizado ${hora(dados?.historico?.consultado_em)}.</p>`;
  if(modo==='discos')return `${titulo('Armazenamento','harddisk')}<div class="extra-linhas">${(h.discos||[]).map(d=>linha(d.montagem,atual?numero(d.uso_pct,'%',true):'Sem leitura atual')).join('')||'<p>Aguardando coleta.</p>'}</div><p class="nota">Espaço ocupado por montagem, não atividade do disco. Métricas publicadas pelo Luna Host.</p>`;
  return null;
}

export const ESTILOS_EXTRAS=`
.extra-linhas{margin-top:18px;display:flex;flex-direction:column;gap:8px}.extra-linha{display:flex;justify-content:space-between;gap:18px;align-items:center;padding:12px 14px;border-radius:14px;background:#08090d;font-size:14px;line-height:1.5}.extra-linha>span{color:var(--secondary-text-color,#9ba5b8);min-width:0;overflow-wrap:anywhere}.extra-linha strong{font-size:14px;font-weight:600;text-align:right;letter-spacing:0;max-width:60%;overflow-wrap:anywhere;color:#f4f6fa}.extra-linha strong.normal{color:#32c98e}.extra-linha strong.atencao{color:#e5a540}.extra-atividade{margin-top:18px;display:flex;flex-direction:column;gap:8px}.extra-atividade article{display:flex;align-items:baseline;gap:12px;padding:13px 14px;border-radius:14px;background:#08090d}.extra-marcador{width:7px;height:7px;flex:none;background:#38c3e3;border-radius:50%}.extra-atividade article>div{flex:1;min-width:0}.extra-atividade strong{font-size:14px;font-weight:600;letter-spacing:0;display:block;overflow-wrap:anywhere;color:#f4f6fa}.extra-atividade small{display:block;margin-top:4px;font-size:12px;color:#9ba5b8}.extra-atividade time{font-size:12px;white-space:nowrap;color:#9ba5b8;font-variant-numeric:tabular-nums}.extra-midia{display:flex;align-items:center;gap:12px;font-size:16px;font-weight:600;padding:12px 16px;border-radius:14px;background:#1a1e2a;color:#f4f6fa;margin-top:14px}.extra-grafico{margin:20px 0 0;padding:16px;border-radius:16px;background:#08090d}.extra-grafico figcaption{font-size:14px;font-weight:600;display:flex;justify-content:space-between}.extra-grafico figcaption span{color:#9ba5b8;font-size:12px}.extra-grafico svg{width:100%;height:auto;margin-top:12px;display:block}.extra-eixo path{stroke:#222736;fill:none}.extra-eixo text{fill:#9ba5b8;font-size:10px}.extra-grafico polyline{fill:none;stroke:#38c3e3;stroke-width:2.4;stroke-linejoin:round;stroke-linecap:round}.extra-grafico circle{fill:#38c3e3}details{margin-top:16px}summary{padding:10px 0;min-height:44px;cursor:pointer;font-size:14px;font-weight:600;color:#38c3e3}summary:focus-visible{outline:3px solid #38c3e3;outline-offset:3px}@media(max-width:480px){.extra-atividade article{flex-wrap:wrap}.extra-atividade time{margin-left:18px}.extra-linha{gap:12px;padding:10px 12px}.extra-linha strong{font-size:13px}}
`;
