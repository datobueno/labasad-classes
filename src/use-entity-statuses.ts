import { useEffect, useState } from 'react';
import { api } from './api';
import type { EntityStatus } from './entities';

type Summary = { documentId: string; state: EntityStatus['state']; mock: boolean };
export const entityStateLabels: Record<EntityStatus['state'], string> = { pending: 'Entidades en cola', processing: 'Procesando entidades',
  completed: 'Entidades', skipped: 'Entidades omitidas', failed: 'Error de entidades', not_analyzed: 'Sin analizar' };
export function useEntityStatuses(documentIds: string[]) {
  const [statuses, setStatuses] = useState<Record<string, Summary>>({});
  const key = documentIds.join(',');
  useEffect(() => {
    if (!key) return;
    const ids = key.split(',');
    let timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | null = null, disposed = false;
    let pending = ids;
    async function read() {
      if (disposed || document.visibilityState === 'hidden') return;
      controller?.abort(); controller = new AbortController(); const signal = controller.signal;
      try {
        const values: Summary[] = [];
        for (let offset = 0; offset < pending.length; offset += 50) {
          values.push(...await api<Summary[]>(`/entities/status?documentIds=${pending.slice(offset, offset + 50).join(',')}`, 'GET', undefined, signal));
        }
        if (signal.aborted) return;
        setStatuses(previous => ({ ...previous, ...Object.fromEntries(values.map(value => [value.documentId, value])) }));
        pending = values.filter(value => value.state === 'pending' || value.state === 'processing').map(value => value.documentId);
        if (pending.length) timer = setTimeout(read, 2000);
      } catch { /* The document panel reports actionable API errors without blocking the library. */ }
    }
    function visibility() { if (timer) clearTimeout(timer); if (document.visibilityState === 'hidden') controller?.abort(); else { pending = ids; void read(); } }
    void read(); document.addEventListener('visibilitychange', visibility);
    return () => { disposed = true; controller?.abort(); if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', visibility); };
  }, [key]);
  return statuses;
}
