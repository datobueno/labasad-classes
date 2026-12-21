import React, { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { EntitiesPanel, EntityLoadingRows } from './EntitiesPanel';
import { Button } from './make/components/ui/button';
import type { EntityMention, EntityMentionPage, EntityPage, EntitySnapshot, EntityStatus } from './entities';

const reasons: Record<string, string> = { no_text: 'El PDF no tiene texto extraíble.', unsupported_language: 'El idioma del documento no es compatible.',
  uncertain_language: 'No se pudo determinar el idioma con suficiente certeza.', mixed_language: 'El documento combina idiomas; esta versión requiere un idioma compatible.',
  text_changed: 'El texto del documento ha cambiado.', ner_failed: 'No se pudieron procesar las entidades.', retry_exhausted: 'Se agotaron los reintentos del análisis.' };

export function RemoteEntitiesPanel({ documentId, onLocate, onClear, prepareLocation }: { documentId: string; onLocate: (mention: EntityMention) => void; onClear: () => void; prepareLocation?: (mention: EntityMention) => Promise<void> }) {
  const [status, setStatus] = useState<EntityStatus | null>(null), [snapshot, setSnapshot] = useState<EntitySnapshot | null>(null);
  const [error, setError] = useState(''), [retry, setRetry] = useState(0), [moreBusy, setMoreBusy] = useState(false);
  const next = useRef<number | null>(null), currentRun = useRef<string | null>(null), clear = useRef(onClear); clear.current = onClear;
  const moreRequest = useRef<AbortController | null>(null);
  const publishedRun = useRef<string | null>(null);
  useEffect(() => {
    setStatus(null); setSnapshot(null); setMoreBusy(false); next.current = null; currentRun.current = null; publishedRun.current = null;
    let timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | null = null, disposed = false;
    async function refresh() {
      if (disposed || document.visibilityState === 'hidden') return;
      controller?.abort(); controller = new AbortController(); const signal = controller.signal;
      try {
        const value = await api<EntityStatus>(`/documents/${documentId}/entities/status`, 'GET', undefined, signal);
        if (signal.aborted) return;
        if (currentRun.current !== value.runId) { moreRequest.current?.abort(); setMoreBusy(false); clear.current(); setSnapshot(null); currentRun.current = value.runId; publishedRun.current = null; }
        setStatus(value); setError('');
        if (value.state === 'completed' && value.runId) {
          // A published run is immutable. Keep loaded pages and mention selection on visibility refresh.
          if (publishedRun.current === value.runId) return;
          const page = await api<EntityPage>(`/documents/${documentId}/entities?runId=${value.runId}&limit=50`, 'GET', undefined, signal);
          if (signal.aborted) return;
          if (page.runId !== value.runId) throw Error('La versión de entidades ha cambiado.');
          next.current = page.nextOffset;
          publishedRun.current = page.runId;
          setSnapshot({ documentId, runId: value.runId, mock: value.mock, totalEntities: page.total, groupTotals: page.groupTotals, entities: page.entities.map(entity => ({ ...entity, mentions: [] })) });
        } else setSnapshot(null);
        if (value.state === 'pending' || value.state === 'processing') timer = setTimeout(refresh, 1500);
      } catch (error) { if (!signal.aborted) setError(String(error)); }
    }
    function visibility() {
      if (timer) clearTimeout(timer);
      moreRequest.current?.abort(); setMoreBusy(false);
      if (document.visibilityState === 'hidden') controller?.abort(); else void refresh();
    }
    void refresh(); document.addEventListener('visibilitychange', visibility);
    return () => { disposed = true; controller?.abort(); moreRequest.current?.abort(); if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', visibility); clear.current(); };
  }, [documentId, retry]);
  async function more() {
    if (!snapshot || next.current === null || moreBusy) return;
    const controller = new AbortController(); moreRequest.current?.abort(); moreRequest.current = controller;
    try {
      setMoreBusy(true); setError('');
      const page = await api<EntityPage>(`/documents/${documentId}/entities?runId=${snapshot.runId}&limit=50&offset=${next.current}`, 'GET', undefined, controller.signal);
      if (controller.signal.aborted || page.runId !== currentRun.current) return;
      next.current = page.nextOffset;
      setSnapshot(previous => previous?.runId === page.runId ? { ...previous, groupTotals: page.groupTotals, entities: [...previous.entities, ...page.entities.filter(entity => !previous.entities.some(item => item.id === entity.id)).map(entity => ({ ...entity, mentions: [] }))] } : previous);
    } catch (error) { if (!controller.signal.aborted) setError(String(error)); }
    finally { if (!controller.signal.aborted) setMoreBusy(false); }
  }
  return <>
    {error && <div className="entities-message" role="alert"><p>{error}</p><Button type="button" variant="outline" onClick={() => { clear.current(); setSnapshot(null); setRetry(value => value + 1); }}>Reintentar lectura</Button></div>}
    {!status && !error && <p className="entities-message" role="status">Cargando entidades…</p>}
    {status && status.state !== 'completed' && <p className="entities-message" role="status">
      {status.state === 'not_analyzed' ? 'Sin analizar. Los documentos anteriores no se procesan automáticamente.'
        : status.state === 'pending' ? 'Entidades en cola.'
        : status.state === 'processing' ? `Procesando entidades: ${Math.floor(status.completedChars / Math.max(1, status.totalChars) * 100)} %`
        : reasons[status.reason ?? ''] ?? 'No se pudieron procesar las entidades.'}
    </p>}
    {!!status?.missingPages.length && <p className="entities-message">Cobertura textual: páginas sin texto extraíble: {status.missingPages.join(', ')}.</p>}
    {((!status && !error) || (status?.state === 'completed' && !snapshot && !error)) && <EntityLoadingRows />}
    {snapshot && <EntitiesPanel prepareLocation={prepareLocation} snapshot={snapshot} onLocate={onLocate} loadMentions={(entityId, offset, signal) =>
      api<EntityMentionPage>(`/documents/${documentId}/entities/${entityId}/mentions?runId=${snapshot.runId}&offset=${offset}&limit=50`, 'GET', undefined, signal)} />}
    {moreBusy && <EntityLoadingRows />}
    {snapshot && next.current !== null && <div className="entities-content"><Button type="button" variant="outline" disabled={moreBusy} onClick={() => void more()}>{moreBusy ? 'Cargando…' : 'Más entidades'}</Button></div>}
  </>;
}
