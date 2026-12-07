/** Ambiente exclusivo de desenvolvimento: nunca entra no manifesto de produção. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
const raiz = resolve(fileURLToPath(new URL('../../integracoes/aurora_conversa/painel/', import.meta.url)));
const pagina = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Luna — ambiente isolado</title><style>html,body{margin:0;background:#0c121d}.aviso-fixture{margin:0;padding:5px 12px;background:#242334;color:#efd9ac;font:11px system-ui;line-height:1.5}painel-aurora{display:block}</style><p class="aviso-fixture">AMBIENTE ISOLADO · DADOS SINTÉTICOS · NENHUM COMANDO FÍSICO</p><painel-aurora></painel-aurora><script type="module" src="/ambiente.js"></script></html>`;
const tipos = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.ttf': 'font/ttf', '.json': 'application/json', '.png': 'image/png' };
createServer(async (pedido, resposta) => {
  const caminho = new URL(pedido.url, 'http://127.0.0.1').pathname;
  resposta.setHeader('Cache-Control', 'no-store');
  if (caminho === '/') { resposta.setHeader('Content-Type', 'text/html; charset=utf-8'); resposta.end(pagina); return; }
  if (caminho === '/favicon.ico') { resposta.writeHead(204).end(); return; }
  if (caminho === '/ambiente.js') { resposta.setHeader('Content-Type', tipos['.js']); resposta.end(await readFile(new URL('./ambiente.js', import.meta.url))); return; }
  const prefixo = ['/luna-painel/', '/aurora-painel/'].find(item => caminho.startsWith(item));
  if (!prefixo) { resposta.writeHead(404).end(); return; }
  const arquivo = resolve(raiz, '.' + decodeURIComponent(caminho.slice(prefixo.length - 1)));
  if (!arquivo.startsWith(raiz + sep) || !tipos[extname(arquivo)]) { resposta.writeHead(404).end(); return; }
  try { resposta.setHeader('Content-Type', tipos[extname(arquivo)]); resposta.end(await readFile(arquivo)); }
  catch { resposta.writeHead(404).end(); }
}).listen(4184, '127.0.0.1', () => console.log('Luna isolada em http://127.0.0.1:4184'));
