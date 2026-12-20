import { defineConfig } from 'vite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, relative, extname, sep } from 'node:path';

const engine = resolve('.zotero-build/reader/build/web');
function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(resolve(directory, entry.name)) : [resolve(directory, entry.name)]);
}
export default defineConfig({
  build: { rollupOptions: { input: { main: resolve('index.html'), reader: resolve('zotero-reader.html') } } },
  plugins: [{
    name: 'goodpoint-zotero-web',
    configureServer(server) {
      server.middlewares.use('/zotero-engine', (req, res, next) => {
        const path = resolve(engine, '.' + decodeURIComponent((req.url ?? '/').split('?')[0]));
        if (!path.startsWith(engine + sep) || !existsSync(path)) { res.statusCode = 404; res.end('Run npm run build:zotero'); return; }
        try {
          const types: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm', '.woff': 'font/woff' };
          res.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream');
          res.end(readFileSync(path));
        } catch { next(); }
      });
    },
    generateBundle() {
      if (!existsSync(resolve(engine, 'goodpoint-manifest.json'))) throw Error('Run npm run build:zotero before building GoodPoint');
      for (const path of files(engine)) this.emitFile({ type: 'asset', fileName: 'zotero-engine/' + relative(engine, path).split(sep).join('/'), source: readFileSync(path) });
    },
  }],
});
