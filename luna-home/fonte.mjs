// Uma única consulta compartilhada entre cartões, ligada à conexão autenticada HA.
export const PRAZO_LEITURA = 120;
export function idade(instante, agora = Date.now()) {
  if (!Number.isFinite(instante)) return null;
  const segundos = (agora / 1000) - instante;
  return segundos >= -5 ? Math.max(0, segundos) : null;
}
export function leituraAtual(instante, agora) {
  const segundos = idade(instante, agora);
  return segundos !== null && segundos <= PRAZO_LEITURA;
}
export function numero(valor, unidade = '', percentual = false) {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0 || (percentual && valor > 100)) return 'Sem leitura';
  return `${valor.toLocaleString('pt-BR', {maximumFractionDigits: 1})}${unidade ? ` ${unidade}` : ''}`;
}
export function estadoContainer(item, atual) {
  if (!atual) return {texto:'Sem coleta atual',tom:'atencao'};
  if (item.nome === 'aurora-satelite-fix-permissions-1' && item.estado === 'exited') return {texto:'Tarefa encerrada',tom:'neutro'};
  const reserva = ['whisper','piper'].includes(item.nome) ? 'Reserva · ' : '';
  if (item.estado !== 'running') return {texto:`${reserva}${item.estado || 'Desconhecido'}`,tom:'atencao'};
  if (item.saude === 'unhealthy') return {texto:`${reserva}Falha no healthcheck`,tom:'erro'};
  if (item.saude === 'starting') return {texto:`${reserva}Inicializando`,tom:'atencao'};
  return {texto:`${reserva}${item.saude === 'healthy' ? 'Healthcheck OK' : 'Em execução'}`,tom:item.saude === 'healthy' ? 'normal' : 'neutro'};
}
export function recortarResposta(plataforma, central, saude) {
  const h=plataforma?.host || {};
  return {
    consultado_em:Date.now()/1000,
    disponivel:plataforma?.disponivel === true,
    host:{coletado_em:h.coletado_em,cpu_pct:h.cpu_pct,ram_pct:h.ram_pct,temp_cpu_c:h.temp_cpu_c,
      uptime_s:h.uptime_s,discos:h.discos || [],rede:h.rede || [],tailscale:h.tailscale,
      containers:(h.containers || []).map(({nome,estado,saude})=>({nome,estado,saude})),
      servicos:(h.servicos || []).map(({nome,estado,subestado})=>({nome,estado,subestado}))},
    computadores:plataforma?.computadores || {},
    luna:central?.luna || null,
    canalLuna:typeof central?.luna?.conectada==='boolean',
    automacoes:(central?.casa?.automacoes || []).slice(0,40).map(({id,nome,estado,ultima_execucao})=>({id,nome,estado,ultima_execucao})),
    eventos:(plataforma?.eventos || []).slice(-20).map(({tipo,origem,instante,sequencia})=>({tipo,origem,instante,sequencia})),
    saude:saude?{verificado_em:saude.verificado_em,servicos:(saude.servicos || []).map(({id,nome,disponivel,detalhe})=>({id,nome,disponivel,detalhe}))}:null,
  };
}

const fontes = new WeakMap();
export class FonteLunaHome {
  constructor(conexao) {
    this.conexao=conexao; this.ouvintes=new Set(); this.dados=null; this.erro=null;
    this.pendente=null; this.ultimaTentativa=0; this.geracao=0;this.historico=null;this.historicoPedido=null;this.historicoTentativa=0;
    this.aoVisivel=()=>this.pulsar();
    this.aoDesconectar=()=>{this.geracao++;this.pendente=null;this.historicoPedido=null;this.historico=null;this.historicoTentativa=0;this.dados=null;this.erro='Home Assistant desconectado. Aguardando reconexão.';this.emitir();};
    this.aoReconectar=()=>{this.ultimaTentativa=0;this.pulsar();};
  }
  assinar(ouvinte) {
    this.ouvintes.add(ouvinte);
    if(this.ouvintes.size===1) {
      this.timer=setInterval(()=>this.pulsar(),15000);
      globalThis.document?.addEventListener('visibilitychange',this.aoVisivel);
      this.conexao.addEventListener?.('disconnected',this.aoDesconectar);
      this.conexao.addEventListener?.('ready',this.aoReconectar);
    }
    this.pulsar();
    ouvinte(this.dados,this.erro);
    let ativa=true;
    return ()=>{
      if(!ativa)return;ativa=false;
      this.ouvintes.delete(ouvinte);
      if(!this.ouvintes.size) {
        clearInterval(this.timer); this.timer=null;
        globalThis.document?.removeEventListener('visibilitychange',this.aoVisivel);
        this.conexao.removeEventListener?.('disconnected',this.aoDesconectar);
        this.conexao.removeEventListener?.('ready',this.aoReconectar);
        this.geracao++; this.dados=null; this.ultimaTentativa=0;this.pendente=null;this.historicoPedido=null;
      }
    };
  }
  emitir() { for(const f of this.ouvintes) f(this.dados,this.erro); }
  async pulsar() {
    if(!this.ouvintes.size || globalThis.document?.hidden || this.conexao.connected===false) return;
    // Mesmo com a rede lenta, a passagem do tempo invalida os valores no cartão.
    this.emitir();
    if(this.pendente || Date.now()-this.ultimaTentativa<30000) return;
    const geracao=this.geracao;
    this.ultimaTentativa=Date.now();
    this.pendente=(async()=>{
      let limite;
      try {
        const pedidos=Promise.allSettled([
          this.conexao.sendMessagePromise({type:'aurora_conversa/plataforma',acao:'consultar'}),
          this.conexao.sendMessagePromise({type:'aurora_conversa/central',acao:'consultar'}),
          this.conexao.sendMessagePromise({type:'aurora_conversa/estado'}),
        ]);
        const respostas=await Promise.race([pedidos,new Promise((_,recusar)=>{
          limite=setTimeout(()=>recusar(new Error('Prazo excedido')),16000);
        })]);
        if(geracao!==this.geracao || !this.ouvintes.size) return;
        const [p,c,s]=respostas;
        if(respostas.every(r=>r.status==='rejected')) throw new Error('Canal indisponível');
        this.dados=recortarResposta(p.status==='fulfilled'?p.value:null,c.status==='fulfilled'?c.value:null,s.status==='fulfilled'?s.value:null);
        this.dados.historico=this.historico;
        this.erro=null;
      } catch {
        if(geracao!==this.geracao) return;
        this.dados=null; this.erro='Não foi possível atualizar. A conexão será consultada novamente.';
      } finally {
        clearTimeout(limite);
        if(geracao===this.geracao)this.pendente=null;
        if(geracao===this.geracao) this.emitir();
      }
    })();
    return this.pendente;
  }
  async consultarHistorico() {
    if(!this.ouvintes.size || globalThis.document?.hidden || this.conexao.connected===false || this.historicoPedido || Date.now()-this.historicoTentativa<300000)return;
    const geracao=this.geracao;this.historicoTentativa=Date.now();
    this.historicoPedido=(async()=>{
      let limite;
      try{
        const r=await Promise.race([this.conexao.sendMessagePromise({type:'aurora_conversa/plataforma',acao:'historico',dados:{horas:3}}),new Promise((_,reject)=>{limite=setTimeout(()=>reject(new Error('Prazo excedido')),16000);})]);
        if(geracao!==this.geracao || !this.ouvintes.size)return;
        this.historico={consultado_em:Date.now()/1000,amostras:(r?.amostras || []).slice(0,480).map(({instante,cpu_pct,ram_pct,quantidade})=>({instante,cpu_pct,ram_pct,quantidade}))};
      }catch{if(geracao===this.geracao)this.historico={erro:true,amostras:[]};}
      finally{clearTimeout(limite);if(geracao===this.geracao){this.historicoPedido=null;if(this.dados)this.dados.historico=this.historico;this.emitir();}}
    })();return this.historicoPedido;
  }
}
export function fonteDaConexao(conexao) {
  if(!fontes.has(conexao)) fontes.set(conexao,new FonteLunaHome(conexao));
  return fontes.get(conexao);
}
