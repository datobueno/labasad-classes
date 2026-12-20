import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api, apiBase, type HighlightRecord, type Page } from './api';
import { canonicalSelection } from './zotero-annotations';
import { isReaderMessage, readerMessage, type CanonicalSelection, type PdfSelection, type ReaderAnchorList, type ReaderWrite } from './zotero-reader-bridge';

export type ZoteroReaderHandle = { addHighlight: () => void; clearSelection: () => void; navigate: (target: { highlightId?: string; startOffset?: number; endOffset?: number }) => void; command: (name: string) => void };
type Props = {
  documentId: string; title: string; pages: Page[]; highlights: HighlightRecord[]; hasText?: boolean;
  onSelection: (selection: (CanonicalSelection & { rect: number[] }) | null) => void;
  onAnnotationSelected: (id: string) => void; onSaved: () => void; onFallback: () => void;
};
export const ZoteroReaderHost = forwardRef<ZoteroReaderHandle, Props>(function ZoteroReaderHost(props, ref) {
  const frame = useRef<HTMLIFrameElement>(null), callbacks = useRef(props); callbacks.current = props;
  const [loadId, setLoadId] = useState(() => crypto.randomUUID());
  const [ready, setReady] = useState(false), [error, setError] = useState(''), [unresolved, setUnresolved] = useState(0), [saving, setSaving] = useState(false);
  const readyRef = useRef(false), busy = useRef(false), sendRef = useRef<(type: string, payload: unknown) => void>(() => {});
  const failed = useRef(new Map<string, () => Promise<void>>());
  useImperativeHandle(ref, () => ({
    addHighlight: () => { if (!busy.current && readyRef.current) { busy.current = true; setSaving(true); sendRef.current('saveSelection', null); } },
    clearSelection: () => sendRef.current('command', 'clear'),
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
      if (type === 'ready') { clearTimeout(timeout); readyRef.current = true; setReady(true); if (!failed.current.size) setError(''); return; }
      if (type === 'error') { setError(typeof (payload as any)?.message === 'string' ? (payload as any).message : 'Error del lector PDF.'); busy.current = false; setSaving(false); return; }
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
    return () => { controller.abort(); clearTimeout(timeout); window.removeEventListener('message', handle); callbacks.current.onSelection(null); readyRef.current = false; };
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
    {(!ready || saving || error || unresolved > 0 || props.hasText === false) && <div className="zotero-status" role={error ? 'alert' : 'status'}>
      <span>{error || (saving ? 'Guardando subrayado…' : !ready ? 'Abriendo PDF…' : props.hasText === false ? 'Este PDF no contiene texto extraíble. La selección y la búsqueda de texto no están disponibles.' : `${unresolved} subrayados requieren la vista de texto para localizarse.`)}</span>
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
