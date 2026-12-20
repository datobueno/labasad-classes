import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { patchZotero } from './patch-zotero.mjs';
import { createHash } from 'node:crypto';

const revision = '0b70029124530423683dfd1b56ffc3b867d53b17';
const root = resolve('.zotero-build/reader');
function run(cmd, args, cwd = root, env = {}) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) throw Error(`${cmd} ${args.join(' ')} failed`);
}
mkdirSync(resolve('.zotero-build'), { recursive: true });
if (!existsSync(resolve(root, '.git'))) run('git', ['clone', '--no-checkout', 'https://github.com/zotero/reader.git', root], process.cwd());
const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
if (head !== revision) run('git', ['checkout', revision]);
run('git', ['submodule', 'update', '--init', '--recursive']);
if (!existsSync(resolve(root, 'node_modules/.package-lock.json'))) run('npm', ['ci', '--no-audit', '--no-fund']);
patchZotero(root);
if (!existsSync(resolve(root, 'build/web/pdf/build/pdf.worker.mjs'))) run('bash', ['pdfjs/build'], root, { PDFJS_CONFIG: 'web' });
run('npx', ['--no-install', 'webpack', '--config-name', 'web']);
for (const name of ['reader.js', 'reader.css', 'pdf/build/pdf.mjs', 'pdf/build/pdf.worker.mjs', 'pdf/web/viewer.html', 'pdf/web/viewer.mjs']) {
  if (!existsSync(resolve(root, 'build/web', name))) throw Error(`Missing web asset: ${name}`);
}
copyFileSync(resolve(root, 'COPYING'), resolve(root, 'build/web/COPYING'));
copyFileSync(resolve('scripts/patch-zotero.mjs'), resolve(root, 'build/web/goodpoint-source-patch.mjs'));
writeFileSync(resolve(root, 'build/web/goodpoint-manifest.json'), JSON.stringify({ revision, source: `https://github.com/zotero/reader/tree/${revision}`,
  patch: 'goodpoint-source-patch.mjs', patchDigest: createHash('sha256').update(readFileSync(resolve('scripts/patch-zotero.mjs'))).digest('hex'),
  localeRevision: readFileSync(resolve(root, '.zotero-locale-commit'), 'utf8').trim(),
  submodules: spawnSync('git', ['submodule', 'status', '--recursive'], { cwd: root, encoding: 'utf8' }).stdout.trim() }, null, 2));
// Keep the full patched source checkout and pinned lockfiles alongside the artifact.
console.log('Zotero web engine ready; source and license in .zotero-build/reader');
