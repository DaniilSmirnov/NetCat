import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
await mkdir('.test-preview', { recursive: true });
await build({ entryPoints: ['tests/browser-fixture.mjs'], outdir: '.test-preview', entryNames: 'app', bundle: true, splitting: true, format: 'esm', target: ['chrome105'] });
const html = (await readFile('index.html', 'utf8')).replace('./assets/app.css', './app.css').replace('./assets/app.js', './app.js');
await writeFile('.test-preview/index.html', html);
console.log('Simulated UI at http://localhost:8765/.test-preview/ (not a real device)');
