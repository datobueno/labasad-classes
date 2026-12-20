import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://localhost:5181';
const api = 'http://127.0.0.1:8787';
const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* Already stopped. */ }
  }
  process.exitCode = code;
  // A watcher or pending connection must not keep the other service alive.
  setTimeout(() => {
    for (const child of children) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already stopped. */ }
    }
    process.exit(code);
  }, 5000).unref();
}

function start(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit', detached: true });
  children.push(child);
  child.once('error', error => { console.error(error.message); stop(1); });
  child.once('exit', code => stop(code ?? 1));
}

async function requireFreePort(port, host) {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(Error(`El puerto ${port} está ocupado. Detén la instancia anterior y vuelve a ejecutar npm run dev. No se usará otro puerto.`)));
    probe.listen(port, host, () => probe.close(resolve));
  });
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));

try {
  await requireFreePort(5181, 'localhost');
  await requireFreePort(8787, '127.0.0.1');
  console.log(`GoodPoint: ${origin} · API: ${api}`);
  start([root + 'server/node_modules/tsx/dist/cli.mjs', 'watch', 'index.ts'], root + 'server', {
    ...process.env, PORT: '8787', FRONTEND_ORIGIN: origin,
  });
  let ready = false;
  for (let attempt = 0; attempt < 120 && !stopping; attempt++) {
    try {
      const response = await fetch(api + '/api/health', {
        headers: { Origin: origin }, signal: AbortSignal.timeout(1000),
      });
      ready = response.ok && response.headers.get('access-control-allow-origin') === origin
        && (await response.json()).status === 'ok';
      if (ready) {
        const preflight = await fetch(api + '/api/research', {
          method: 'OPTIONS', signal: AbortSignal.timeout(1000),
          headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-local-client' },
        });
        ready = preflight.ok && preflight.headers.get('access-control-allow-origin') === origin
          && preflight.headers.get('access-control-allow-methods')?.split(',').includes('POST');
      }
      if (ready) break;
    } catch { /* Wait for backend initialization. */ }
    await delay(250);
  }
  if (!stopping) {
    if (!ready) throw Error(`La API no está disponible para consultas desde ${origin} en el puerto 8787. Revisa el arranque y el origen CORS del backend mostrado arriba.`);
    start([root + 'node_modules/vite/bin/vite.js', '--host', 'localhost', '--port', '5181', '--strictPort'], root, {
      ...process.env, VITE_API_BASE_URL: api,
    });
  }
} catch (error) {
  console.error(error.message);
  stop(1);
}
