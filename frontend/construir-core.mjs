import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = dirname(fileURLToPath(import.meta.url));
const destino = resolve(raiz, '../integracoes/aurora_conversa/painel/central/core/luna-core.js');
mkdirSync(dirname(destino), { recursive: true });
await build({
  entryPoints: [resolve(raiz, 'core-3d/luna-core.tsx')],
  outfile: destino,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  treeShaking: true,
  legalComments: 'none',
  logLevel: 'silent',
});
console.log(JSON.stringify({ core3d: 'aprovado', arquivo: destino }));
