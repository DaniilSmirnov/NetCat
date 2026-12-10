import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const root = JSON.parse(await readFile('package.json', 'utf8'));
const seen = new Set(); const notices = [];
async function visit(name) {
  if (seen.has(name)) return; seen.add(name);
  let folder;
  try { folder = dirname(require.resolve(`${name}/package.json`)); }
  catch { folder = join(process.cwd(), 'node_modules', name); }
  const pkg = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
  const licenseFiles = (await readdir(folder)).filter(f => /^(?:licen[sc]e|copying)(?:\.|$)/i.test(f));
  const licenses = await Promise.all(licenseFiles.map(f => readFile(join(folder, f), 'utf8')));
  if (!licenses.length) throw new Error(`Missing license for ${name}`);
  notices.push(`${name}@${pkg.version}\n${'='.repeat(60)}\n${licenses.join('\n')}\n`);
  for (const dep of Object.keys(pkg.dependencies ?? {})) await visit(dep);
}
for (const dep of Object.keys(root.dependencies)) await visit(dep);
await writeFile('THIRD_PARTY_NOTICES.txt', notices.join('\n') + '\nscrcpy-server 3.3.3 — Copyright Romain Vimont / Genymobile. Apache License 2.0.\nSource: https://github.com/Genymobile/scrcpy/tree/v3.3.3\nFull license: vendor/scrcpy-LICENSE.txt\n');
