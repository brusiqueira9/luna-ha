import {writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const semAcao={action:'none'};
const info={action:'more-info'};
const colunas={columns:12,rows:'auto'};
const cabecalho=(titulo,icone)=>({type:'heading',heading:titulo,icon:`mdi:${icone}`,heading_style:'title'});
const texto=content=>({type:'markdown',content,text_only:true,grid_options:colunas});
const cartao=modo=>({type:'custom:luna-home-cartao',modo,grid_options:colunas});
const secao=(...cards)=>({type:'grid',cards});
const navegar=(name,icon,path)=>({type:'button',name,icon:`mdi:${icon}`,icon_height:'28px',show_state:false,
  tap_action:{action:'navigate',navigation_path:path},hold_action:semAcao,double_tap_action:semAcao,
  grid_options:{columns:6,rows:2}});
const entidade=(entity,name,opcoes={})=>({type:'tile',entity,name,tap_action:info,icon_tap_action:info,
  hold_action:semAcao,double_tap_action:semAcao,grid_options:colunas,...opcoes});
const cena=(id,name,icon)=>entidade(`scene.quarto_${id}`,name,{icon:`mdi:${icon}`,
  tap_action:{action:'perform-action',perform_action:'scene.turn_on',target:{entity_id:`scene.quarto_${id}`},
    confirmation:{text:`Ativar a cena ${name} no quarto? A iluminação será alterada.`}},
  grid_options:{columns:6,rows:1}});
const luz=()=>entidade('light.quarto_luz_do_quarto','Luz do quarto',{
  icon:'mdi:lightbulb-outline',color:'amber',features:[{type:'light-brightness'}],features_position:'bottom',
  icon_tap_action:{action:'toggle'},grid_options:{columns:12,rows:2}});
const view=(title,path,icon,sections,extra={})=>({title,path,icon:`mdi:${icon}`,show_icon_and_title:true,
  type:'sections',max_columns:3,dense_section_placement:true,
  theme:'Liquid Glass · Luna Home',sections,...extra});
const cenas=()=>[
  cena('leitura','Leitura','book-open-page-variant-outline'),
  cena('relaxar','Relaxar','sofa-outline'),
  cena('cinema','Cinema','movie-open-outline'),
  cena('boa_noite','Boa noite','moon-waning-crescent'),
];
const operacaoScript=(entity,name,icon)=>entidade(entity,name,{icon:`mdi:${icon}`,
  tap_action:{action:'perform-action',perform_action:'script.turn_on',target:{entity_id:entity},
    confirmation:{text:`${name}? Esta ação pode mudar o aplicativo e o foco da TV.`}}});

export const dashboard={title:'Luna | Home',views:[
  {title:'Início',path:'inicio',icon:'mdi:home-outline',type:'panel',theme:'Liquid Glass · Luna Home',
    cards:[{type:'custom:luna-home-cartao',modo:'fusion'}]},
  view('Luna AI','luna-ai','creation',[
    secao(cartao('luna')),
    secao(cabecalho('Uma conversa, muitas possibilidades','chat-outline'),
      texto('Peça à Luna para cuidar da luz, consultar o HomeLab ou acessar as funções de mídia existentes.\n\nNo painel, escolha Luna AI no menu para conversar. A Central de Comando reúne a visão operacional.'),
      navegar('Painel Luna','chat-outline','/luna-painel/luna.html'),
      navegar('Central de Comando','view-dashboard-outline','/luna'),
      entidade('assist_satellite.aurora_quarto_assist_satellite','Satélite do quarto'),
      texto('O estado do satélite é independente da sessão web e da ponte Assistente. Um satélite ocioso não confirma que o microfone esteja capturando.')),
    secao(cartao('atividade'),cartao('rede')),
  ]),
  view('Casa','casa','home-heart',[
    secao(cabecalho('Quarto','bed-king-outline'),luz(),...cenas(),
      cena('luz_maxima','Luz máxima','brightness-7'),cena('dormir','Dormir','sleep')),
    secao(cabecalho('Ambientes','floor-plan'),texto('### Tudo no lugar\nO quarto possui iluminação e cenas conectadas. Sala de estar e cozinha estão cadastradas; ainda não há controles domésticos disponíveis nessas áreas.'),
      entidade('binary_sensor.tv_box_luna','TV Box · acesso à rede'),
      navegar('Dispositivos','devices','/config/devices/dashboard'),navegar('Multimídia','television-play','/luna-home/multimidia')),
    secao({type:'history-graph',title:'Luz do quarto · últimas 12 horas',hours_to_show:12,entities:[{entity:'light.quarto_luz_do_quarto',name:'Iluminação'}]},cartao('rotinas')),
  ]),
  view('Clima','clima','weather-partly-cloudy',[
    {...secao({...cartao('clima_graficos'),grid_options:{columns:'full',rows:'auto'}}),column_span:2},
    secao(cartao('clima_detalhes')),
    secao(cabecalho('Outra perspectiva','weather-cloudy'),{type:'weather-forecast',entity:'weather.forecast_casa',name:'Met.no · fonte complementar',show_current:true,show_forecast:false},
      texto('Open-Meteo reúne a previsão principal e os acumulados por dia de Brasília. Met.no permanece como perspectiva complementar; não foi medida superioridade de precisão entre os provedores.\n\nTemperatura, sensação e precipitação são estimativas de modelos, não medições de uma estação em casa.'),
      entidade('sensor.sun_next_setting','Próximo pôr do sol')),
  ]),
  view('Multimídia','multimidia','play-circle-outline',[
    secao(cartao('midia'),entidade('binary_sensor.tv_box_luna','TV Box · rede')),
    secao(cabecalho('Player Kodi','kodi'),entidade('media_player.192_168_3_212','Kodi · quarto',{
      icon:'mdi:kodi',state_content:['state','media_title'],features_position:'bottom',
      features:[{type:'media-player-playback',controls:['media_play_pause','media_stop']}]}),
      {type:'conditional',conditions:[{condition:'state',entity:'media_player.192_168_3_212',state:['playing','paused','buffering']}],card:entidade('media_player.192_168_3_212','Volume do Kodi',{features_position:'bottom',features:[{type:'media-player-volume-slider'}]})},
      texto('O Home Assistant publica o volume quando há player ativo. Nenhum conteúdo inicia ao abrir esta página. A abertura de apps depende do Android TV Remote e pode mudar o foco da TV.'),
      operacaoScript('script.abrir_kodi_na_tv_do_quarto','Abrir Kodi','kodi'),
      operacaoScript('script.abrir_youtube_na_tv_do_quarto','Abrir YouTube','youtube')),
    secao(cabecalho('Sua central de mídia','movie-open-outline'),
      texto('Filmes, séries e controles continuam na Luna. Abra a central e escolha Media Center no menu, com os fluxos de autorização e confirmação já implementados.'),
      navegar('Abrir central Luna','play-box-outline','/luna'),navegar('Biblioteca do HA','music-box-outline','/media-browser'),
      cartao('servicos_resumo')),
  ]),
  view('HomeLab','homelab','server-outline',[
    secao(cartao('homelab'),cartao('rede')),
    secao(cartao('windows'),cartao('discos')),
    secao(cartao('servicos_resumo'),navegar('Mais detalhes na Luna','server-network','/luna'),texto('Na central, escolha Infraestrutura para explorar os computadores e o histórico.')),
    {...secao({...cartao('historico'),grid_options:{columns:'full',rows:'auto'}}),column_span:2},
    secao({type:'history-graph',title:'CPU e RAM · PC Principal',hours_to_show:3,entities:[
      {entity:'sensor.usuario_amd_ryzen_9_5900x_cpu_total_load',name:'CPU'},
      {entity:'sensor.usuario_total_memory_memory_load',name:'RAM'},
    ]},texto('Histórico registrado pelo Home Assistant. Lacunas representam ausência de amostras; os valores atuais acima vencem após 120 segundos.')),
  ]),
  view('Automações','automacoes','auto-fix',[
    secao(cabecalho('Luz e ambientes','lightbulb-auto-outline'),...cenas(),
      entidade('automation.aurora_controle_da_luz_do_quarto','Controle da luz do quarto',{
        icon:'mdi:lightbulb-auto-outline',state_content:['state','last_triggered']})),
    secao(cabecalho('Rotinas da Luna','creation'),
      entidade('automation.aurora_identidade_e_capacidades','Identidade e capacidades da Luna',{state_content:['state','last_triggered']}),
      entidade('automation.jarvis_pesquisar_filmes','Pesquisar filmes na TV',{state_content:['state','last_triggered']}),
      navegar('Automações do HA','auto-fix','/config/automation/dashboard'),navegar('Abrir central Luna','timeline-outline','/luna')),
    secao(cabecalho('Acesso à mídia','television-play'),
      operacaoScript('script.abrir_kodi_na_tv_do_quarto','Abrir Kodi','kodi'),
      operacaoScript('script.abrir_youtube_na_tv_do_quarto','Abrir YouTube','youtube'),
      texto('Automações mostram o estado habilitado e a última execução observada. Abrir detalhes não dispara uma rotina. As cenas e os scripts pedem confirmação antes de atuar.')),
    secao(cartao('rotinas')),
  ]),
]};

if(process.argv[1]===fileURLToPath(import.meta.url)){
  writeFileSync(new URL('dashboard.json',import.meta.url),JSON.stringify(dashboard,null,2)+'\n');
  console.log(`Luna | Home: ${dashboard.views.length} views geradas.`);
}
