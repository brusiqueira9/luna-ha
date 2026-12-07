import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = dirname(fileURLToPath(import.meta.url));
const destino = resolve(raiz, '../integracoes/aurora_conversa/painel/central/telemetria/echarts.js');
mkdirSync(dirname(destino), { recursive: true });
await build({
  entryPoints: [resolve(raiz, 'charts/echarts.ts')],
  outfile: destino,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  treeShaking: true,
  legalComments: 'none',
  logLevel: 'silent',
});
console.log(JSON.stringify({ echarts: 'aprovado', arquivo: destino }));
