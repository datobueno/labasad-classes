import { FileText, BookOpen } from 'lucide-react';
import { Button } from './make/components/ui/button';
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api, apiBase, type HighlightRecord, type Page } from './api';
import { canonicalSelection } from './zotero-annotations';
import { isReaderMessage, readerMessage, type CanonicalSelection, type PdfSelection, type ReaderAnchorList, type ReaderWrite, type ReaderLocation } from './zotero-reader-bridge';

export type ZoteroReaderHandle = { addHighlight: () => void; clearSelection: () => void; locate: (target: ReaderLocation | null) => void; prepareLocation: (target: ReaderLocation) => Promise<void>; navigate: (target: { highlightId?: string; startOffset?: number; endOffset?: number }) => void; command: (name: string) => void };
type Props = {
  documentId: string; title: string; pages: Page[]; highlights: HighlightRecord[]; hasText?: boolean;
  onSelection: (selection: (CanonicalSelection & { rect: number[] }) | null) => void;
  onAnnotationSelected: (id: string) => void; onSaved: () => void; onFallback: () => void;
};
export const ZoteroReaderHost = forwardRef<ZoteroReaderHandle, Props>(function ZoteroReaderHost(props, ref) {
  const frame = useRef<HTMLIFrameElement>(null), callbacks = useRef(props); callbacks.current = props;
  const [loadId, setLoadId] = useState(() => crypto.randomUUID());
  const [reading, setReading] = useState(false), [readingLoading, setReadingLoading] = useState(true), [readingError, setReadingError] = useState('');
  const [locationError, setLocationError] = useState('');
  const [ready, setReady] = useState(false), [error, setError] = useState(''), [unresolved, setUnresolved] = useState(0), [saving, setSaving] = useState(false);
  const readyRef = useRef(false), busy = useRef(false), sendRef = useRef<(type: string, payload: unknown) => void>(() => {});
  const failed = useRef(new Map<string, () => Promise<void>>());
  const locationRef = useRef<ReaderLocation | null>(null);
  const preparations = useRef(new Map<string, { target: ReaderLocation; resolve: () => void; reject: (error: Error) => void }>());
  useImperativeHandle(ref, () => ({
    addHighlight: () => { if (!busy.current && readyRef.current) { busy.current = true; setSaving(true); sendRef.current('saveSelection', null); } },
    clearSelection: () => sendRef.current('command', 'clear'),
    locate: target => { locationRef.current = target; setLocationError(''); if (readyRef.current) sendRef.current('locate', target); },
    prepareLocation: target => new Promise<void>((resolve, reject) => {
      const id = crypto.randomUUID(); preparations.current.set(id, { target, resolve, reject });
      if (readyRef.current) sendRef.current('prepareLocation', { id, target });
    }),
    navigate: target => sendRef.current('navigate', target), command: name => sendRef.current('command', name),
  }), []);
  useEffect(() => {
    const controller = new AbortController(); let initialized = false;
    function send(type: string, payload: unknown, requestId?: string, transfer: Transferable[] = []) {
      frame.current?.contentWindow?.postMessage(readerMessage(props.documentId, loadId, type, payload, requestId), location.origin, transfer);
    }
    sendRef.current = send;
    const timeout = setTimeout(() => { if (!readyRef.current) setError('El PDF no ha terminado de abrirse. Puedes reintentar o usar la vista de texto.'); }, 45000);
    async function initialize() {
      if (initialized) return; initialized = true;
      try {
        const [response, anchors, highlights] = await Promise.all([
          fetch(`${apiBase}/documents/${props.documentId}/file`, { signal: controller.signal }),
          api<ReaderAnchorList>(`/documents/${props.documentId}/reader-annotations`, 'GET', undefined, controller.signal),
          api<HighlightRecord[]>(`/documents/${props.documentId}/highlights`, 'GET', undefined, controller.signal),
        ]);
        if (!response.ok) throw Error(`No se pudo cargar el PDF (${response.status}).`);
        const buffer = await response.arrayBuffer();
        let viewState: unknown;
        try { viewState = JSON.parse(localStorage.getItem(`goodpoint.pdf-view.${props.documentId}.${anchors.fileDigest}`) || 'null'); } catch { viewState = null; }
        digest.current = anchors.fileDigest;
        if (!controller.signal.aborted) send('init', { buffer, pages: props.pages, highlights, anchors, viewState, title: props.title }, undefined, [buffer]);
      } catch (e) { if (!controller.signal.aborted) setError(String(e)); }
    }
    async function handle(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow || !isReaderMessage(event.data, props.documentId, loadId) || controller.signal.aborted) return;
      const { type, payload, requestId } = event.data;
      if (type === 'boot') { await initialize(); return; }
      if (type === 'ready') { clearTimeout(timeout); readyRef.current = true; setReady(true); if (!failed.current.size) setError(''); if (locationRef.current) send('locate', locationRef.current); for (const [id, task] of preparations.current) send('prepareLocation', { id, target: task.target }); return; }
      if (type === 'locationPrepared') { const value = payload as { id: string; error?: string }; const task = preparations.current.get(value.id); if (task) { preparations.current.delete(value.id); if (value.error) task.reject(Error(value.error)); else task.resolve(); } return; }
      if (type === 'readingMode') { const state = payload as { enabled: boolean; loading: boolean; error?: string }; setReading(state.enabled); setReadingLoading(state.loading); setReadingError(state.error || ''); return; }
      if (type === 'error') { setError(typeof (payload as any)?.message === 'string' ? (payload as any).message : 'Error del lector PDF.'); busy.current = false; setSaving(false); return; }
      if (type === 'locationUnavailable' && locationRef.current) setLocationError('Se muestra la página. Para resaltar esta aparición con precisión, usa la vista de texto.');
      if (type === 'selection') {
        if (!payload) { callbacks.current.onSelection(null); return; }
        try {
          const selection = payload as PdfSelection;
          if (!Array.isArray(selection.rect) || selection.rect.length !== 4 || selection.rect.some(n => !Number.isFinite(n))) throw Error('Posición de selección no válida.');
          const canonical = canonicalSelection(selection, callbacks.current.pages);
          callbacks.current.onSelection({ ...canonical, rect: selection.rect });
        } catch (e) { callbacks.current.onSelection(null); setError(String(e)); }
      }
      if (type === 'unresolved') setUnresolved(Array.isArray((payload as any)?.ids) ? (payload as any).ids.length : 0);
      if (type === 'annotationSelected' && typeof (payload as any)?.highlightId === 'string') callbacks.current.onAnnotationSelected((payload as any).highlightId);
      if (type === 'viewState' && digest.current) {
        try { localStorage.setItem(`goodpoint.pdf-view.${props.documentId}.${digest.current}`, JSON.stringify(payload)); } catch { /* Preferences may be unavailable. */ }
      }
      if (type === 'saved') { busy.current = false; setSaving(false); setError(''); callbacks.current.onSelection(null); }
      if (type === 'save' || type === 'delete') {
        const value = payload as { annotationId: string; body: ReaderWrite };
        if (!value || !/^[a-zA-Z0-9_-]{1,80}$/.test(value.annotationId)) { send('response', { error: 'Identidad de anotación no válida.' }, requestId); return; }
        const persist = async () => {
          const result = await api(`/documents/${props.documentId}/reader-annotations/${value.annotationId}`, type === 'save' ? 'PUT' : 'DELETE', type === 'save' ? value.body : undefined, controller.signal);
          if (controller.signal.aborted) return;
          failed.current.delete(value.annotationId); if (!failed.current.size) setError(''); send('response', { value: result }, requestId); callbacks.current.onSaved();
        };
        try { await persist(); }
        catch (e) {
          if (!controller.signal.aborted) { failed.current.set(value.annotationId, persist); setError(String(e)); busy.current = false; setSaving(false); send('response', { error: String(e) }, requestId); }
        }
      }
    }
    window.addEventListener('message', handle);
    return () => { for (const task of preparations.current.values()) task.reject(Error('El lector ha cambiado.')); preparations.current.clear(); controller.abort(); clearTimeout(timeout); window.removeEventListener('message', handle); callbacks.current.onSelection(null); readyRef.current = false; };
  }, [props.documentId, loadId]);
  const digest = useRef('');
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    api<ReaderAnchorList>(`/documents/${props.documentId}/reader-annotations`, 'GET', undefined, controller.signal)
      .then(anchors => { if (!controller.signal.aborted) sendRef.current('sync', { highlights: props.highlights, anchors }); })
      .catch(e => { if (!controller.signal.aborted) setError(String(e)); });
    return () => controller.abort();
  }, [props.highlights, props.documentId, ready]);
  return <div className="zotero-host" aria-busy={!ready || saving}>
    <iframe ref={frame} title={`PDF: ${props.title}`} src={`${import.meta.env.BASE_URL}zotero-reader.html?documentId=${encodeURIComponent(props.documentId)}&loadId=${loadId}`} />
    <Button type="button" variant="secondary" size="icon" className="reader-mode-toggle" disabled={!ready || readingLoading || saving}
      aria-label={reading ? 'Ver PDF original' : 'Volver al modo lectura'} title={reading ? 'Ver PDF original' : 'Volver al modo lectura'}
      onClick={() => { setReadingLoading(true); sendRef.current('command', 'toggleReadingMode'); }}>
      {reading ? <FileText size={16} aria-hidden="true" /> : <BookOpen size={16} aria-hidden="true" />}
    </Button>
    {(readingLoading || readingError) && ready && <div className="reader-mode-status" role="status">{readingLoading ? 'Preparando modo lectura…' : readingError}</div>}
    {(!ready || saving || error || locationError || unresolved > 0 || props.hasText === false) && <div className="zotero-status" role={error || locationError ? 'alert' : 'status'}>
      <span>{error || locationError || (saving ? 'Guardando subrayado…' : !ready ? 'Abriendo PDF…' : props.hasText === false ? 'Este PDF no contiene texto extraíble. La selección y la búsqueda de texto no están disponibles.' : `${unresolved} subrayados requieren la vista de texto para localizarse.`)}</span>
      {error && <button type="button" onClick={() => {
        if (failed.current.size) {
          setSaving(true);
          (async () => { for (const persist of [...failed.current.values()]) await persist(); sendRef.current('command', 'clear'); busy.current = false; })()
            .catch(e => setError(String(e))).finally(() => setSaving(false));
        }
        else { readyRef.current = false; setReady(false); setLoadId(crypto.randomUUID()); setError(''); }
      }}>Reintentar</button>}
      <button type="button" onClick={props.onFallback}>Vista de texto</button>
    </div>}
  </div>;
});
