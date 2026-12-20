// Builds cf-dist/_worker.js: the whole editor (dist/, without the tutorial videos) bundled with pages.js and proxy.js
// into one Worker for Cloudflare Pages. Not minified, so the code part can be read in the deployed file.
//   npm run build && node worker/build-pages.mjs
//   npx wrangler pages deploy cf-dist --project-name <your project>
import { build } from 'esbuild';
import { readFileSync, readdirSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const dist = here('../dist');
const out = here('../cf-dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' }; // prettier-ignore

const files = {};
(function walk(dir, rel) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const r = rel + '/' + name;
    if (statSync(p).isDirectory()) {
      if (r !== '/tutorial') walk(p, r); // the videos are streamed from GitHub Pages instead
    } else if (!name.startsWith('_')) files[r] = [TYPES[extname(name)] || 'application/octet-stream', readFileSync(p).toString('base64')]; // prettier-ignore
  }
})(dist, '');

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
writeFileSync(join(out, 'files.js'), 'export default ' + JSON.stringify(files) + ';\n');
writeFileSync(join(out, 'entry.js'), `import { site } from ${JSON.stringify(here('./pages.js'))};\nimport files from './files.js';\nexport default site(files);\n`); // prettier-ignore
await build({ entryPoints: [join(out, 'entry.js')], outfile: join(out, '_worker.js'), bundle: true, format: 'esm', minify: false, target: 'es2022', legalComments: 'none' }); // prettier-ignore
rmSync(join(out, 'files.js'));
rmSync(join(out, 'entry.js'));
const size = statSync(join(out, '_worker.js')).size;
console.log(`cf-dist/_worker.js: ${Object.keys(files).length} files, ${(size / 1024).toFixed(0)} KB`);
