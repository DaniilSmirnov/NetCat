import { build } from 'esbuild';
import './notices.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
await mkdir('assets', { recursive: true });
await build({ entryPoints: ['src/main.js'], outdir: 'assets', entryNames: 'app', chunkNames: '[name]-[hash]',
  bundle: true, splitting: true, format: 'esm', target: ['chrome105'], minify: true, legalComments: 'eof',
  metafile: true }).then(async result => {
    await writeFile('assets/build-manifest.json', JSON.stringify({ files: Object.keys(result.metafile.outputs) }, null, 2) + '\n');
  });
