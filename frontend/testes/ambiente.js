/* Dados declaradamente sintéticos, exclusivos dos testes locais. */
import '/aurora-painel/aurora.js';
const agora = () => Date.now() / 1000;
const host = () => ({ coletado_em: agora(), cpu_pct: 17.4, cpu_nucleos: 4, cpu_mhz: 3700, cpu_modelo: 'Processador de teste', temp_cpu_c: 47, ram_pct: 48.1, ram_usada_bytes: 8e9, ram_total_bytes: 16e9, swap_pct: 0, uptime_s: 198300, carga: [0.7,0.6,0.5], gpu: {nome:'GPU de teste',uso_pct:4,temp_c:42,vram_usada_mib:450,vram_total_mib:2048}, discos: [{montagem:'/',total_bytes:512e9,usado_bytes:180e9,uso_pct:35.2}], rede:[{interface:'enp1s0',rx_bps:750000,tx_bps:90000}], containers:[{nome:'homeassistant',estado:'running',saude:'healthy',imagem:'homeassistant:stable',reinicios:0,cpu_pct:2,memoria_bytes:700e6},{nome:'n8n',estado:'running',saude:'healthy',imagem:'n8n:stable',reinicios:0,cpu_pct:1,memoria_bytes:280e6},{nome:'jellyfin',estado:'running',saude:'',imagem:'jellyfin:stable',reinicios:0,cpu_pct:0.2,memoria_bytes:180e6},{nome:'local_engine',estado:'running',saude:'',imagem:'local_engine:stable',reinicios:0,cpu_pct:0.1,memoria_bytes:400e6}],servicos:[{nome:'aurora-ponte-voz.service',escopo:'usuario',estado:'active',subestado:'running'},{nome:'luna-host.service',escopo:'usuario',estado:'active',subestado:'running'},{nome:'jbl-keepalive.timer',escopo:'usuario',estado:'active',subestado:'waiting'}] });
let modo = 'normal'; const chamadas = []; let revisao = 0;
const textosPendentes = [];
const responderTexto = (texto, conversa = 'conversa-assistente-isolada') => {
  const pendente = textosPendentes.shift();
  if (!pendente) return false;
  pendente.resolver({ conversation_id: conversa, response: { response_type: 'action_done', speech: { plain: { speech: texto } } } });
  return true;
};
const assinaturas = new Map();
const conexao = new EventTarget();
conexao.connected = true; conexao.socket = { readyState: 1, bufferedAmount: 0 };
conexao.subscribeMessage = async (evento, pedido) => { assinaturas.set(pedido.type, evento); return () => { if (assinaturas.get(pedido.type) === evento) assinaturas.delete(pedido.type); }; };
const hass = {user:{id:'usuario-isolado',name:'Usuário',is_admin:true},connection:conexao,states:{}, async callWS(pedido) {
  if (pedido.type === 'aurora_conversa/live/enviar' || pedido.type === 'aurora_conversa/live/parar') return {};
  chamadas.push(structuredClone(pedido));
  if (modo === 'erro') throw new Error('Falha local de teste');
  if (pedido.type === 'aurora_conversa/texto_assistente') return new Promise((resolver, rejeitar) => textosPendentes.push({ pedido: structuredClone(pedido), resolver, rejeitar }));
  if (pedido.type.startsWith('assist_pipeline/')) throw new Error('Assist não é um caminho de conversa autorizado neste fixture Assistente');
  if (pedido.type === 'aurora_conversa/estado') return {verificado_em:new Date().toISOString(),servicos:[{id:'homeassistant',nome:'Home Assistant',disponivel:true,detalhe:'Sessão de teste isolada'},{id:'assistente',nome:'Voz em Tempo Real',disponivel:true,detalhe:'Configuração de teste; não representa sessão ativa'}]};
  if (pedido.type === 'aurora_conversa/plataforma') {
    if (pedido.acao === 'consultar') return {disponivel:true,coletado_em:agora(),host:host(),computadores:{homelab:{estado:'online',atualizacao:'atual',coletado_em:agora()},pc_principal:{nome:'PC Principal',estado:'online',atualizacao:'atual',coletado_em:agora(),medidas:{cpu_pct:8.2,temp_cpu_c:41,gpu_pct:2,temp_gpu_c:39,vram_usada_mb:820,vram_total_mb:8192,ram_pct:40.1,ram_usada_gb:12.8,ram_total_gb:32,ram_disponivel_gb:19.2,disco_pct:1,temp_disco_c:35,rede_envio_kbs:20,rede_recepcao_kbs:92}}},energia:{homelab:{disponivel:true,habilitada:false,estado:'ocioso'},pc_principal:{disponivel:true,habilitada:false,simulacao_disponivel:true,estado:'simulacao'}},permissoes:{containers:['jellyfin'],servicos:['jbl-keepalive.timer']},operacional:{preferencias:{movimento_reduzido:false},memorias:[],tarefas:[],regras:[],incidentes:[],auditoria:[]},eventos:[]};
    if (pedido.acao === 'historico') return {amostras:Array.from({length:24},(_,indice)=>({coletado_em:agora()-3600+indice*150,cpu_pct:14+indice/2,ram_pct:48+indice/30,temp_cpu_c:45+indice/10}))};
    if (['operacao','energia'].includes(pedido.acao)) {
      if (pedido.dados.etapa === 'preparar') return {estado:'aguardando_confirmacao',identificador:'revisao-local',confirmacao:'CONFIRMAR TESTE',expira_em:agora()+60,resposta:'Ambiente isolado. Nenhuma operação será executada.'};
      return {estado:'confirmacao_simulada',confirmado:false,resposta:'Confirmação simulada. Nenhum desligamento agendado.'};
    }
    return {estado:'nao_executado',confirmado:false,resposta:'Operação bloqueada no ambiente isolado.'};
  }
  if (pedido.type === 'aurora_conversa/central') {
    if (pedido.acao === 'consultar') return {luna:{conectada:false,sessoes_prontas:0,ferramentas_ativas:0},midia:{disponivel:true,estado:'idle',titulo:null,aplicativo:'Kodi',duracao:null,posicao:null,atualizado_em:agora()},casa:{entidades:[{id:'light.ambiente',nome:'Quarto',estado:'on',brilho_pct:45,operavel:true}],automacoes:[{id:'automation.exemplo',nome:'Iluminação do quarto',estado:'on'}],scripts:[]},capacidades:{filmes:true,series:true,youtube:true,historico:true},operacao_pendente:false};
    if (pedido.acao === 'midia') {
      if (pedido.dados.operacao === 'historico') return {estado:'historico_consultado',confirmado:true,itens:[{tipo:'filme',titulo:'Título local de teste',posicao_segundos:1200}]};
      if (String(pedido.dados.operacao).startsWith('preparar')) return {estado:'pronto_para_reproduzir',confirmado:false,resposta:'Seleção preparada no ambiente isolado.',revisao:{id:`revisao-${++revisao}`,tipo:'filme',titulo:pedido.dados.mensagem??pedido.dados.titulo??'Série de teste',expira_em:agora()+180}};
    }
    return {estado:'nao_executado',confirmado:false,resposta:'O teste não executa ações reais.'};
  }
  throw new Error('Contrato não implementado no ambiente de teste');
}};
const painel = document.querySelector('painel-aurora'); painel.hass = hass;
window.ambienteLuna = { chamadas, hass, responderTexto, textoPendente() { return textosPendentes.length > 0; },
  falharTexto() { textosPendentes.shift()?.rejeitar(new Error('Falha Assistente exclusivamente isolada')); },
  emitirLive(evento) { assinaturas.get('aurora_conversa/live')?.(evento); }, assinaturaLive() { return assinaturas.has('aurora_conversa/live'); },
  // Compatibilidade dos roteiros históricos locais: responde ao WS Assistente, nunca abre pipeline Assist.
  emitirAssist(evento) { if (evento.type === 'intent-end') responderTexto(evento.data?.intent_output?.response?.speech?.plain?.speech); }, assinaturaAssist() { return textosPendentes.length > 0; },
  definirModo(valor) {modo=valor;}, desconectar() {conexao.connected=false;conexao.dispatchEvent(new Event('disconnected'));painel.hass={...hass};}, reconectar() {conexao.connected=true;painel.hass={...hass};}, trocarUsuario() {painel.hass={...hass,user:{id:'segundo-isolado',is_admin:true},connection:{connected:true}};} };
