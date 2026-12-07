import type { Registro } from './tipos.js';

export function objeto(valor: unknown): Registro { return valor !== null && typeof valor === 'object' && !Array.isArray(valor) ? valor as Registro : {}; }
export function lista(valor: unknown): Registro[] { return Array.isArray(valor) ? valor.filter(item => item !== null && typeof item === 'object' && !Array.isArray(item)) as Registro[] : []; }
export function numero(valor: unknown): number | null { return typeof valor === 'number' && Number.isFinite(valor) ? valor : null; }
export function texto(valor: unknown, ausente = 'Indisponível'): string { return typeof valor === 'string' && valor.trim() ? valor : numero(valor) !== null ? String(valor) : ausente; }
export function instante(valor: unknown): number | null {
  if (numero(valor) !== null) return (valor as number) > 1e12 ? valor as number : (valor as number) * 1000;
  const recebido = typeof valor === 'string' ? Date.parse(valor) : NaN;
  return Number.isFinite(recebido) ? recebido : null;
}
export function formatarNumero(valor: unknown, unidade = '', casas = 1): string {
  const real = numero(valor);
  return real === null ? 'Indisponível' : real.toLocaleString('pt-BR', { maximumFractionDigits: casas }) + unidade;
}
export function formatarBytes(valor: unknown, taxa = false): string {
  const real = numero(valor);
  if (real === null || real < 0) return 'Indisponível';
  const indice = real === 0 ? 0 : Math.min(4, Math.floor(Math.log(real) / Math.log(1024)));
  return formatarNumero(real / 1024 ** indice, ` ${['B', 'KiB', 'MiB', 'GiB', 'TiB'][indice]}${taxa ? '/s' : ''}`);
}
export function horario(valor: unknown): string { const data = instante(valor); return data === null ? 'Sem atualização' : new Date(data).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
export function atual(valor: unknown, agora = Date.now(), prazo = 120_000): boolean { const data = instante(valor); return data !== null && agora - data >= -5000 && agora - data <= prazo; }
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, conteudo?: string, classe?: string): HTMLElementTagNameMap[K] {
  const elemento = document.createElement(tag);
  if (conteudo !== undefined) elemento.textContent = conteudo;
  if (classe) elemento.className = classe;
  return elemento;
}
export function botao(rotulo: string, callback: () => void | Promise<void>, variacao: 'primario' | 'secundario' | 'perigo' | 'sutil' = 'secundario'): HTMLButtonElement {
  const elemento = el('button', rotulo, `botao botao-${variacao}`); elemento.type = 'button';
  elemento.addEventListener('click', () => { void Promise.resolve().then(callback).catch(() => { elemento.dispatchEvent(new CustomEvent('falha-luna', { bubbles: true, composed: true, detail: 'A solicitação não foi concluída. Consulte o estado antes de tentar novamente.' })); }); });
  return elemento;
}
export function painel(titulo: string, descricao?: string): HTMLElement {
  const elemento = el('section', undefined, 'painel');
  const cabecalho = el('header', undefined, 'painel-cabecalho'); cabecalho.append(el('h2', titulo));
  if (descricao) cabecalho.append(el('p', descricao, 'nota'));
  elemento.append(cabecalho); return elemento;
}
export function status(rotulo: string, tipo: 'ok' | 'alerta' | 'erro' | 'neutro' = 'neutro'): HTMLElement { const elemento = el('span', rotulo, `status status-${tipo}`); elemento.dataset.tipo = tipo; return elemento; }
export function vazio(titulo: string, descricao: string): HTMLElement { const elemento = el('div', undefined, 'estado-vazio'); elemento.append(el('h3', titulo), el('p', descricao)); return elemento; }
export function linha(rotulo: string, valor: string): HTMLElement { const elemento = el('div', undefined, 'linha-dado'); elemento.append(el('span', rotulo), el('strong', valor)); return elemento; }
export function campo(rotulo: string, tipo = 'text'): { elemento: HTMLLabelElement; entrada: HTMLInputElement } {
  const elemento = el('label', undefined, 'campo'); elemento.append(el('span', rotulo, 'campo-rotulo'));
  const entrada = el('input'); entrada.type = tipo; entrada.autocomplete = 'off'; elemento.append(entrada); return { elemento, entrada };
}
export function icone(nome: string): SVGSVGElement {
  const caminhos: Record<string, string> = {
    'visao-geral': 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    assistente: 'M12 3a8 8 0 1 0 8 8M12 7a4 4 0 1 0 4 4M12 3v8h8M17 3l4 4',
    infraestrutura: 'M3 3h18v6H3zM3 15h18v6H3zM7 6h.01M7 18h.01M12 9v6',
    servicos: 'm12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
    casa: 'm3 10 9-7 9 7M5 9v12h14V9M9 21v-7h6v7',
    midia: 'M3 4h18v14H3zM8 22h8M12 18v4M10 8l5 3-5 3z',
    atividade: 'M3 12h4l3-8 4 16 3-8h4',
    menu: 'M4 6h16M4 12h16M4 18h16',
    atualizar: 'M20 7v5h-5M4 17v-5h5M5 8a8 8 0 0 1 13-3l2 2M4 17l2 2a8 8 0 0 0 13-3',
    microfone: 'M9 4a3 3 0 0 1 6 0v8a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6',
    processador: 'M7 7h10v10H7zM3 9h4M3 15h4M17 9h4M17 15h4M9 3v4M15 3v4M9 17v4M15 17v4M10 10h4v4h-4z',
    memoria: 'M4 6h16v12H4zM8 10h2v4H8zM14 10h2v4h-2zM7 18v3M12 18v3M17 18v3',
    rede: 'M4 16a11 11 0 0 1 16 0M7 19a7 7 0 0 1 10 0M1 12a16 16 0 0 1 22 0M12 22h.01',
    temperatura: 'M9 4a3 3 0 0 1 6 0v10a5 5 0 1 1-6 0zM12 7v10M17 6h3M17 10h2',
    automacao: 'M13 2 4 14h7l-1 8 10-13h-8z',
    cerebro: 'M12 5a4 4 0 0 0-7-1 4 4 0 0 0-2 7 4 4 0 0 0 1 7 4 4 0 0 0 8 1V5M12 5a4 4 0 0 1 7-1 4 4 0 0 1 2 7 4 4 0 0 1-1 7 4 4 0 0 1-8 1M6 8l3 2M5 15l4-1M18 8l-3 2M19 15l-4-1',
    sinal: 'M4 20v-4M9 20V11M14 20V7M19 20V3',
    seta: 'M5 12h14M13 6l6 6-6 6',
  };
  const elemento = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [chave, valor] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) elemento.setAttribute(chave, valor);
  const caminho = document.createElementNS(elemento.namespaceURI, 'path'); caminho.setAttribute('d', caminhos[nome] ?? caminhos['atividade'] ?? ''); elemento.append(caminho); return elemento;
}
