import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const raiz = dirname(fileURLToPath(import.meta.url));
const resultado = spawnSync(process.execPath, [resolve(raiz, 'node_modules/typescript/bin/tsc'), '-p', resolve(raiz, 'tsconfig.json')], { stdio: 'inherit' });
if (resultado.status !== 0) process.exit(resultado.status ?? 1);
const destino = resolve(raiz, '../integracoes/aurora_conversa/painel/central');
mkdirSync(destino, { recursive: true });
writeFileSync(resolve(destino, 'central.css'), ['central.css', 'comando-referencia.css', 'paginas.css'].map(nome => readFileSync(resolve(raiz, 'estilos', nome), 'utf8')).join('\n'));
const core = spawnSync(process.execPath, [resolve(raiz, 'construir-core.mjs')], { stdio: 'inherit' });
if (core.status !== 0) process.exit(core.status ?? 1);
const echarts = spawnSync(process.execPath, [resolve(raiz, 'construir-echarts.mjs')], { stdio: 'inherit' });
if (echarts.status !== 0) process.exit(echarts.status ?? 1);
// A versão registrada no HA e as URLs de cada import precisam mudar juntas.
// O service worker pode servir dependências antigas mesmo após recarregar o painel.
const versaoVozWeb = 'voz-web-20261029-1';
for (const [arquivo, anterior, novo] of [
  ['aplicacao.js', "from './voz.js';", `from './voz.js?v=${versaoVozWeb}';`],
  ['voz.js', "from '../sessao-assistente.js';", `from '../sessao-assistente.js?v=${versaoVozWeb}';`],
]) {
  const caminho = resolve(destino, arquivo);
  const conteudo = readFileSync(caminho, 'utf8');
  if (!conteudo.includes(anterior)) throw new Error('Import da voz mudou no build: ' + arquivo);
  writeFileSync(caminho, conteudo.replace(anterior, novo));
}
const arquivos = [];
function conferir(pasta, prefixo = '') {
  for (const item of readdirSync(pasta, { withFileTypes: true })) {
    const nome = prefixo + item.name;
    if (item.isDirectory()) conferir(resolve(pasta, item.name), nome + '/');
    else if (/\.(?:js|css)$/.test(nome)) {
      const conteudo = readFileSync(resolve(pasta, item.name));
      // O chunk R3F inclui bibliotecas de terceiros que usam Math.random para UUIDs.
      // Mantemos a guarda contra fixtures/eval e preservamos a verificação completa nos artefatos próprios.
      const vendor = nome === 'core/luna-core.js' || nome === 'telemetria/echarts.js';
      const padraoRecusado = vendor ? /fixture|eval\(/ : /fixture|Math\.random\(|eval\(/;
      if (padraoRecusado.test(conteudo.toString())) throw new Error('Artefato de produção contém padrão recusado: ' + nome);
      arquivos.push({ arquivo: nome, bytes: conteudo.length, sha256: createHash('sha256').update(conteudo).digest('hex') });
    }
  }
}
conferir(destino);
writeFileSync(resolve(destino, 'manifesto.json'), JSON.stringify({ versao: 'central-4.0.2', arquivos }, null, 2));
console.log(JSON.stringify({ build: 'aprovado', arquivos: arquivos.length, bytes: arquivos.reduce((total, arquivo) => total + arquivo.bytes, 0) }));
