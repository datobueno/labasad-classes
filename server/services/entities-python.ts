import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { nerResult, type NerResult } from './entities-core.js';
import { z } from 'zod';

export interface EntityNer {
  detect(text: string): Promise<{ language: 'es' | 'en' | null; reason: string | null }>;
  analyze(text: string, language: 'es' | 'en'): Promise<NerResult>;
  close(): void;
}
export function makeEntityNer(mock: boolean): EntityNer {
  if (mock) return { async detect() { return { language: 'es', reason: null }; },
    async analyze() { return { model: 'mock', modelVersion: '1', mentions: [] }; }, close() {} };
  const localPython = fileURLToPath(new URL('../../.validation/entities-venv/bin/python', import.meta.url));
  const script = fileURLToPath(new URL('./entity-ner.py', import.meta.url));
  let child: ChildProcessWithoutNullStreams | null = null, buffer = '', closed = false;
  let pending: { id: string; resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> } | null = null;
  function stop() {
    const process = child; child = null; buffer = '';
    if (pending) { clearTimeout(pending.timer); pending.reject(Error('NER_PROCESS_STOPPED')); pending = null; }
    process?.kill();
  }
  function request(operation: string, text: string, language?: string): Promise<unknown> {
    if (closed || pending) return Promise.reject(Error('NER_UNAVAILABLE'));
    if (!child) {
      const process = child = spawn(globalThis.process.env.ENTITIES_PYTHON ?? (existsSync(localPython) ? localPython : 'python3'), [script], { stdio: 'pipe', env: { ...globalThis.process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1', RAYON_NUM_THREADS: '1' } });
      process.stderr.resume(); // Diagnostics can contain source text; never forward them.
      process.on('error', () => { if (child === process) stop(); });
      process.on('exit', () => { if (child === process) stop(); });
      process.stdout.on('data', data => {
        if (child !== process) return;
        buffer += data.toString('utf8');
        if (buffer.length > 16_000_000) { stop(); return; }
        const newline = buffer.indexOf('\n');
        if (newline < 0) return;
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        try {
          const value = JSON.parse(line);
          if (!pending || value.id !== pending.id || value.version !== 1) { stop(); return; }
          const task = pending; pending = null; clearTimeout(task.timer);
          if (value.error) task.reject(Error('NER_FAILED')); else task.resolve(value);
        } catch { stop(); }
      });
      process.stdout.setEncoding('utf8');
    }
    return new Promise((resolve, reject) => {
      const id = randomUUID(), timer = setTimeout(stop, 90000);
      pending = { id, timer, resolve, reject };
      child!.stdin.write(JSON.stringify({ id, version: 1, operation, text, language }) + '\n', error => { if (error) stop(); });
    });
  }
  return {
    async detect(text) { return z.object({ language: z.enum(['es', 'en']).nullable(), reason: z.string().nullable() }).parse(await request('detect', text)); },
    async analyze(text, language) {
      const value = nerResult.parse(await request('analyze', text, language));
      if (value.model !== (language === 'es' ? 'es_core_news_sm' : 'en_core_web_sm') || value.modelVersion !== '3.8.0') throw Error('NER_MODEL_VERSION');
      return value;
    },
    close() { closed = true; stop(); },
  };
}
