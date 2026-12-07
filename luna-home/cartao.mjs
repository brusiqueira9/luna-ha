import {fonteDaConexao, idade, leituraAtual, numero, estadoContainer} from './fonte.mjs?v=20261027-22';
import {fonteClimaDaConexao,desenharClima,ESTILOS_CLIMA} from './meteorologia.mjs?v=20261027-25';
import {desenharExtra,ESTILOS_EXTRAS} from './paineis-extras.mjs?v=20261027-22';

const NOMES={homeassistant:'Home Assistant',n8n:'n8n','linux-voice-assistant':'Luna Voice',
  'jarvis-controller-staging':'Controlador de mídia',jellyfin:'Jellyfin',portainer:'Portainer',
  whisper:'Whisper',piper:'Piper','aurora-satelite-fix-permissions-1':'Preparação do satélite'};
const escapar=v=>String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icone=nome=>`<ha-icon icon="mdi:${nome}" aria-hidden="true"></ha-icon>`;
const tempo=instante=>{const s=idade(instante);return s===null?'Sem data de coleta':s<60?'Atualizado agora':`Coleta há ${Math.floor(s/60)} min`;};
const status=(texto,tom='neutro')=>`<span class="estado ${tom}"><span class="ponto"></span>${escapar(texto)}</span>`;
const dividir=(valor,divisor)=>typeof valor==='number'&&Number.isFinite(valor)?valor/divisor:null;

export class CartaoLunaHome extends HTMLElement {
  constructor(){super();this.attachShadow({mode:'open'});this._dados=null;}
  setConfig(config){
    if(!['fusion','resumo','luna','homelab','windows','servicos','rede','clima_resumo','clima_detalhes','clima_graficos','midia','atividade','rotinas','historico','discos','servicos_resumo'].includes(config.modo)) throw new Error('Modo Luna Home inválido');
    const mudou=this._config?.modo!==config.modo;if(mudou)this.limpar();
    this._config=config;this.renderizar();
    this.vincular();
  }
  set hass(hass){
    const administrador=hass.user?.is_admin===true;
    const mudou=this._conexao!==hass.connection || this._administrador!==administrador;
    this._conexao=hass.connection;this._administrador=administrador;
    this._hass=hass;
    if(this._config?.modo==='fusion'){this.montarFusion();return;}
    if(mudou){this.limpar();this._dados=null;this._erro=null;this._clima=null;this._erroClima=null;this.vincular();}
    if(this._config?.modo?.startsWith('clima_'))fonteClimaDaConexao(hass).atualizarHass(hass);
    if(['resumo','midia','luna'].includes(this._config?.modo) || !hass.user?.is_admin) this.renderizar();
  }
  connectedCallback(){this.vincular();this.renderizar();}
  disconnectedCallback(){this.limpar();}
  limpar(){this._desassinar?.();this._desassinar=null;this._fusionInstance?.unmount?.();this._fusionInstance=null;}
  vincular(){
    if(this._config?.modo==='fusion') return;
    if(!this.isConnected || !this._hass?.user?.is_admin || this._desassinar) return;
    if(this._config?.modo?.startsWith('clima_')){
      this._desassinar=fonteClimaDaConexao(this._hass).assinar((dados,erro)=>{this._clima=dados;this._erroClima=erro;this.renderizar();});return;
    }
    const fonte=fonteDaConexao(this._hass.connection);
    this._desassinar=fonte.assinar((dados,erro)=>{
      this._dados=dados;this._erro=erro;this.renderizar();
      if(this._config?.modo==='historico')fonte.consultarHistorico();
    });
  }
  getCardSize(){return this._config?.modo==='servicos'?5:3;}
  getGridOptions(){return {columns:12,rows:'auto',min_columns:6};}
  instrumento(rotulo,valor,unidade,atual,percentual=false){
    const texto=atual?numero(valor,unidade,percentual):'Sem leitura atual';
    const barra=atual&&percentual&&Number.isFinite(valor)&&valor>=0&&valor<=100;
    return `<div class="medida"><span>${escapar(rotulo)}</span><strong>${texto}</strong>${barra?`<meter min="0" max="100" value="${valor}" aria-label="${escapar(rotulo)}">${valor}%</meter>`:''}</div>`;
  }
  conteudo(){
    const modo=this._config.modo,h=this._dados?.host || {};
    const atual=this._dados?.disponivel&&leituraAtual(h.coletado_em);
    if(modo.startsWith('clima_'))return this._hass?.user?.is_admin?desenharClima(modo,this._clima,this._erroClima):'<h2>Clima da casa</h2><p>Entre com uma conta administrativa para consultar a previsão.</p>';
    if(modo==='resumo'){
      const agora=new Date(),hora=agora.getHours(),ha=this._hass;
      const luz=ha?.states?.['light.quarto_luz_do_quarto'];
      const tv=ha?.states?.['binary_sensor.tv_box_luna'];
      return `<div class="boas-vindas"><img src="/luna-painel/marca/logo/luna-symbol-master.png" alt="Luna" width="64" height="64"><div><h1>${hora<12?'Bom dia':hora<18?'Boa tarde':'Boa noite'}, Usuário.</h1><p>${escapar(ha?.config?.location_name || 'Casa')} · ${escapar(agora.toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'}))}</p></div><time>${agora.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}</time></div><div class="resumo">${status(luz?.state==='on'?'Luz do quarto acesa':luz?.state==='off'?'Luz do quarto apagada':'Luz sem comunicação')}${status(atual?'HomeLab · coleta atual':'HomeLab · sem coleta atual',atual?'normal':'atencao')}${status(tv?.state==='on'?'TV Box · rede acessível':tv?.state==='off'?'TV Box · sem resposta ao ping':'TV Box · sem leitura',tv?.state==='on'?'normal':'atencao')}</div>`;
    }
    if(!this._hass?.user?.is_admin) return '<h2>Dados da infraestrutura</h2><p>Entre com uma conta administrativa para consultar a Luna e o HomeLab.</p>';
    const extra=desenharExtra(modo,this._dados,this._hass);if(extra!==null)return extra;
    if(modo==='luna'){
      const luna=leituraAtual(this._dados?.consultado_em)?this._dados?.luna:null;
      const ponte=h.servicos?.find(s=>s.nome==='aurora-ponte-voz.service');
      const saude=this._dados?.saude,assistente=leituraAtual(Date.parse(saude?.verificado_em)/1000)?saude?.servicos?.find(s=>s.id==='assistente'):null;
      return `<div class="titulo">${icone('creation')}<h2>Luna, por perto.</h2></div><p>Converse, ajuste a luz ou consulte o HomeLab.</p><div class="linhas">${this.linha('Canal Luna',leituraAtual(this._dados?.consultado_em)&&this._dados?.canalLuna?'Acessível':'Sem confirmação')}${this.linha('Assistente',assistente?(assistente.disponivel?'Configurado · cota não consultada':'Indisponível'):'Sem consulta atual')}${this.linha('Voz em Tempo Real',luna?`${luna.sessoes_prontas} sessão(ões) pronta(s)`:'Sem leitura')}${this.linha('Ferramentas em execução',luna?numero(luna.ferramentas_ativas):'Sem leitura')}${this.linha('Ponte Ubuntu',atual&&ponte?`${ponte.estado==='active'?'Serviço ativo':ponte.estado} · ${ponte.subestado}`:'Sem coleta atual')}${this.linha('Hey Luna','Escuta não instrumentada')}</div><p class="nota">Sessões agregadas do HA, independentes da sessão neste navegador. Serviço ativo não comprova microfone ou áudio físico.</p><a class="principal" href="/luna">${icone('chat-outline')}Abrir Luna${icone('arrow-top-right')}</a>`;
    }
    if(modo==='homelab' || modo==='windows'){
      const pc=this._dados?.computadores?.pc_principal;
      const windows=modo==='windows';
      const medidas=windows?pc?.medidas:h;
      const fresco=windows?pc?.estado==='online'&&leituraAtual(pc?.coletado_em):atual;
      const leitura=(campo)=>fresco&&(!windows||leituraAtual(pc?.sensores?.[campo]?.atualizado_em));
      const disco=windows?medidas?.disco_pct:h.discos?.find(d=>d.montagem==='/')?.uso_pct;
      return `<div class="titulo">${icone(windows?'desktop-tower-monitor':'server-outline')}<h2>${windows?'PC Principal':'Servidor HomeLab'}</h2>${status(fresco?'Coleta atual':'Sem coleta atual',fresco?'normal':'atencao')}</div><p>${windows?'Windows · Libre Hardware Monitor':'Ubuntu · Luna Host'}</p><div class="instrumentos">${this.instrumento('CPU',medidas?.cpu_pct,'%',leitura('cpu_pct'),true)}${this.instrumento('Memória RAM',medidas?.ram_pct,'%',leitura('ram_pct'),true)}${this.instrumento('Temperatura CPU',medidas?.temp_cpu_c,'°C',leitura('temp_cpu_c'))}${this.instrumento(windows?'GPU':'Espaço ocupado · /',windows?medidas?.gpu_pct:disco,'%',leitura(windows?'gpu_pct':'disco_pct'),true)}</div>${!windows&&fresco?`<p class="nota">Em execução há ${numero(dividir(h.uptime_s,3600),'h')} · Espaço ocupado, não atividade de disco.</p>`:''}<p class="nota">${tempo(windows?pc?.coletado_em:h.coletado_em)} · Sem coleta não significa computador desligado.</p>`;
    }
    if(modo==='servicos'){
      return `<div class="titulo">${icone('cube-outline')}<h2>Serviços da casa</h2></div><p>Execução observada · reserva identificada</p><div class="linhas">${h.containers?.map(item=>{const s=estadoContainer(item,atual);return this.linha(NOMES[item.nome]||item.nome,status(s.texto,s.tom),true);}).join('')||'<p>Aguardando coleta dos containers.</p>'}</div><p class="nota">${tempo(h.coletado_em)} · Em execução não equivale a saúde validada.</p>`;
    }
    if(modo==='rede'){
      const rede=h.rede?.find(r=>r.interface==='enp2s0');
      return `<div class="titulo">${icone('lan-connect')}<h2>Conexões</h2></div><div class="linhas">${this.linha('Tailscale',atual?(h.tailscale?.online===true?'Nó conectado':h.tailscale?.estado||'Desconhecido'):'Sem coleta atual')}${(h.servicos||[]).filter(s=>['ssh.service','docker.service'].includes(s.nome)).map(s=>this.linha(s.nome==='ssh.service'?'SSH':'Docker',atual?`${s.estado} · ${s.subestado}`:'Sem coleta atual')).join('')}</div><div class="instrumentos">${this.instrumento('Recebimento',dividir(rede?.rx_bps,1024),'KiB/s',atual)}${this.instrumento('Envio',dividir(rede?.tx_bps,1024),'KiB/s',atual)}</div><p class="nota">${tempo(h.coletado_em)} · Interface Ethernet do HomeLab.</p>`;
    }
  }
  linha(nome,valor,html=false){return `<div class="linha"><span>${escapar(nome)}</span><span>${html?valor:escapar(valor)}</span></div>`;}
  montarFusion(){
    if(this._fusionInstance){this._fusionInstance.setHass?.(this._hass);return;}
    if(this._fusionCarregando || typeof window==='undefined')return;
    this._fusionCarregando=true;
    import('/luna-painel/fusion/luna-fusion.js?v=20261201-onda34').then(m=>{
      this._fusionCarregando=false;
      if(this._config?.modo==='fusion'){
        this._fusionInstance=m.mountLunaFusion(this.shadowRoot,this._hass);
      }
    }).catch(()=>{this._fusionCarregando=false;});
  }
  renderizar(){
    if(!this._config) return;
    if(this._config.modo==='fusion'){this.montarFusion();return;}
    const foco=this.shadowRoot.activeElement,focoNoLink=foco?.tagName==='A',href=foco?.getAttribute?.('href');
    const conteudo=`${this.conteudo()}${this._erro?`<p class="nota atencao" role="status">${escapar(this._erro)}</p>`:''}`;
    const existente=this.shadowRoot.querySelector('ha-card');
    if(existente){
      existente.classList?.toggle('compacto',this._config.compacto===true);
      const ordemFoco=[...(existente.querySelectorAll?.('a,summary,[tabindex]')||[])].indexOf(foco);
      // Preserva o slot Lit conectado; recriá-lo torna o link temporariamente não focalizável.
      const rolagens=[...(existente.querySelectorAll?.('[tabindex]')||[])].map(e=>[e.scrollLeft,e.scrollTop]);
      const abertos=[...(existente.querySelectorAll?.('details')||[])].map(e=>e.open);
      existente.innerHTML=conteudo;
      [...(existente.querySelectorAll?.('[tabindex]')||[])].forEach((e,i)=>{if(rolagens[i]){e.scrollLeft=rolagens[i][0];e.scrollTop=rolagens[i][1];}});
      [...(existente.querySelectorAll?.('details')||[])].forEach((e,i)=>{e.open=abertos[i]||false;});
      if(focoNoLink){const links=[...(existente.querySelectorAll?.('a')||[])];(links.find(e=>e.getAttribute('href')===href)||existente.querySelector('a'))?.focus({preventScroll:true});}
      else if(ordemFoco>=0)existente.querySelectorAll('a,summary,[tabindex]')[ordemFoco]?.focus({preventScroll:true});
      return;
    }
    this.shadowRoot.innerHTML=`<style>
      :host{display:block;min-width:0;color:var(--primary-text-color,#f4f6fa);font-family:var(--ha-font-family-body,Manrope,system-ui,sans-serif)}
      *{box-sizing:border-box}ha-card{padding:24px;overflow:hidden;background:var(--ha-card-background,#13161f);border-radius:var(--ha-card-border-radius,22px);border:0;box-shadow:none;transition:background-color .22s cubic-bezier(.16,1,.3,1)}
      h1,h2,p{margin:0}h1{font-size:clamp(22px,2.4vw,30px);line-height:1.2;letter-spacing:-.025em;font-weight:650;color:#f4f6fa}h2{font-size:19px;font-weight:650;line-height:1.3;letter-spacing:-.02em;color:#f4f6fa}p{font-size:14px;line-height:1.6;color:var(--secondary-text-color,#9ba5b8);margin-top:8px}
      .boas-vindas{display:flex;align-items:center;gap:20px}.boas-vindas img{object-fit:contain;flex:none;border-radius:16px;background:#08090d;padding:8px}.boas-vindas time{margin-left:auto;font-size:clamp(44px,4.5vw,64px);font-weight:200;letter-spacing:-.04em;line-height:.95;font-variant-numeric:tabular-nums;white-space:nowrap;color:#f4f6fa}
      .resumo{display:flex;flex-wrap:wrap;gap:10px 14px;margin-top:22px}.resumo .estado{padding:7px 14px;border-radius:99px;background:#08090d}.titulo{display:flex;align-items:center;flex-wrap:wrap;gap:10px}.titulo ha-icon{color:var(--cyan-color,#38c3e3);--mdc-icon-size:22px;width:40px;height:40px;display:inline-flex;align-items:center;justify-content:center;border-radius:13px;background:#1a1e2a}.titulo .estado{margin-left:auto;padding:5px 11px;border-radius:99px;background:#08090d}
      .estado{font-size:12.5px;font-weight:550;line-height:1.4;display:inline-flex;align-items:center;gap:7px;white-space:normal;color:var(--secondary-text-color,#9ba5b8)}.ponto{width:7px;height:7px;border-radius:50%;background:currentColor;flex:none}.normal{color:#32c98e}.atencao{color:#e5a540}.erro{color:#e54861}
      .instrumentos{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:20px}.medida{min-width:0;display:flex;flex-direction:column;gap:6px;padding:14px 16px;border-radius:16px;background:#08090d}.medida>span{font-size:12.5px;color:var(--secondary-text-color,#9ba5b8)}strong{font-size:24px;font-weight:650;line-height:1.25;letter-spacing:-.025em;font-variant-numeric:tabular-nums;color:#f4f6fa}meter{width:100%;height:6px;border:0;border-radius:99px;background:#1a1e2a;margin-top:4px}meter::-webkit-meter-bar{background:#1a1e2a;border:0;height:6px;border-radius:99px}meter::-webkit-meter-optimum-value{background:var(--cyan-color,#38c3e3);border-radius:99px}
      .linhas{margin-top:18px;display:flex;flex-direction:column;gap:8px}.linha{display:flex;justify-content:space-between;gap:16px;align-items:center;padding:11px 14px;border-radius:14px;background:#08090d;font-size:14px;line-height:1.45}.linha>span:last-child{text-align:right;font-weight:550;color:#f4f6fa}.nota{font-size:12.5px;line-height:1.6;margin-top:16px;color:#687285}.principal{display:flex;align-items:center;justify-content:center;gap:10px;min-height:48px;padding:11px 20px;border-radius:16px;background:#f2ede4;color:#11131a;text-decoration:none;font-size:14.5px;font-weight:650;margin-top:20px;transition:transform .16s cubic-bezier(.16,1,.3,1),background-color .18s ease}.principal ha-icon{color:#11131a}.principal:hover{background:#ffffff}.principal:active{transform:scale(.98)}.principal:focus-visible{outline:3px solid var(--cyan-color,#38c3e3);outline-offset:4px}
      @media(max-width:480px){ha-card{padding:20px}.boas-vindas{gap:12px;flex-wrap:wrap}.boas-vindas img{width:48px;height:48px}.boas-vindas>div{flex:1;min-width:170px}.boas-vindas time{font-size:34px;margin-left:0}.resumo{gap:8px;margin-top:16px}.titulo .estado{margin-left:0}.instrumentos{gap:10px}strong{font-size:21px}.linha{font-size:13px;gap:12px;padding:10px 12px}.linha>span{min-width:0;overflow-wrap:anywhere}}
      @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
      @media(prefers-contrast:more){ha-card{background:#0d0f15}}
      ${ESTILOS_CLIMA}${ESTILOS_EXTRAS}
      ha-card.compacto>.linhas{margin-top:12px}ha-card.compacto>.nota,ha-card.compacto>.titulo+p,ha-card.compacto .linhas>.linha:nth-child(4),ha-card.compacto .linhas>.linha:nth-child(6){display:none}
    </style><ha-card class="${this._config.compacto?'compacto':''}">${conteudo}</ha-card>`;
  }
}
if(!customElements.get('luna-home-cartao'))customElements.define('luna-home-cartao',CartaoLunaHome);
