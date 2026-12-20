import { canonicalSelection, engineRange } from './zotero-annotations';
import { isReaderMessage, readerMessage, type FrameInit, type PdfAnnotation, type PdfSelection, type ReaderAnchorList, type ReaderWrite } from './zotero-reader-bridge';
import type { HighlightRecord } from './api';

const query = new URLSearchParams(location.search), documentId = query.get('documentId')!, loadId = query.get('loadId')!;
const origin = location.origin;
const pending = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
// Upstream is a JS library. Only this wrapper sees the adapted API; React never
// reaches through the iframe to _reader, _state or the inner PDF.js document.
let reader: any, init: FrameInit, selection: PdfSelection | null = null, selectionId: string | null = null;
let knownIds: string[] = [], highlights: HighlightRecord[] = [], anchors: ReaderAnchorList;
let serial = Promise.resolve();
function send(type: string, payload: unknown, requestId?: string) {
  if (type === 'selection' && payload) {
    const value = payload as PdfSelection;
    const view = document.querySelector<HTMLIFrameElement>('#primary-view > iframe')?.getBoundingClientRect();
    if (view) payload = { ...value, rect: value.rect.map((coordinate, index) => coordinate + (index % 2 ? view.top : view.left)) };
  }
  parent.postMessage(readerMessage(documentId, loadId, type, payload, requestId), origin);
}
function request(type: string, payload: unknown): Promise<any> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(requestId); reject(Error('El guardado no se ha confirmado. Puedes reintentarlo sin duplicar el subrayado.')); }, 30000);
    pending.set(requestId, { resolve, reject, timer }); send(type, payload, requestId);
  });
}
function report(error: unknown) { send('error', { message: error instanceof Error ? error.message : String(error) }); }
function enqueue(work: () => Promise<void>) { serial = serial.then(work).catch(report); return serial; }
async function loadEngine() {
  const base = new URL('./zotero-engine/', location.href);
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('reader.css', base).href; document.head.append(css);
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script'); script.src = new URL('reader.js', base).href;
    script.onload = () => resolve(); script.onerror = () => reject(Error('No se pudo cargar el motor PDF. Ejecuta npm run build:zotero.')); document.head.append(script);
  });
}
async function resolveHighlight(highlight: HighlightRecord) {
  const pages = init.pages.filter(page => page.startOffset < highlight.endOffset && page.startOffset + page.text.length > highlight.startOffset);
  if (!pages.length || pages.length > 2) throw Error('Este subrayado requiere la vista de texto para recuperar su posición.');
  const segments = [];
  for (const page of pages) segments.push(engineRange(page, await reader.hostPageChars(page.page - 1), highlight.startOffset, highlight.endOffset));
  const annotation = reader.hostAnnotation(segments);
  if (!annotation || canonicalSelection({ segments, annotation, rect: [] }, init.pages).selectedText !== highlight.selectedText) throw Error('No se pudo recuperar el ancla PDF con certeza.');
  return annotation as PdfAnnotation;
}
async function sync(list: HighlightRecord[], saved: ReaderAnchorList) {
  highlights = list; anchors = saved;
  const values = [], unresolved: string[] = [];
  for (const highlight of list) {
    const anchor = saved.annotations.find(a => a.highlightId === highlight.id);
    try {
      const annotation = anchor ? { position: anchor.position, sortIndex: anchor.sortIndex } : await resolveHighlight(highlight);
      const id = anchor?.annotationId ?? `legacy-${highlight.id}`;
      if (!anchor) {
        // Persist an unambiguous recovery without changing the existing UUID,
        // favorite, note or question links. A failed PUT is safe to retry.
        await request('save', { annotationId: id, body: { version: 1, fileDigest: saved.fileDigest, highlightId: highlight.id,
          selectedText: highlight.selectedText, startOffset: highlight.startOffset, endOffset: highlight.endOffset,
          page: highlight.page ?? annotation.position.pageIndex + 1, position: annotation.position, sortIndex: annotation.sortIndex } });
      }
      values.push({ ...annotation, id, type: 'highlight', color: highlight.color, text: highlight.selectedText, comment: highlight.note,
        pageLabel: String(highlight.page ?? annotation.position.pageIndex + 1), tags: [], dateCreated: new Date().toISOString(), dateModified: new Date().toISOString(), authorName: '' });
    } catch { unresolved.push(highlight.id); }
  }
  reader.unsetAnnotations(knownIds.filter(id => !values.some(a => a.id === id)));
  reader.setAnnotations(values); knownIds = values.map(a => a.id);
  send('unresolved', { ids: unresolved });
}
async function save(annotation: PdfAnnotation, packet?: PdfSelection, highlightId?: string) {
  if (annotation.type !== 'highlight') throw Error('Esta integración admite subrayados de texto. Usa el puntero para seleccionar un pasaje.');
  const segments = packet?.segments ?? await reader.hostPositionSelection(annotation.position);
  const canonical = canonicalSelection({ segments, annotation, rect: [] }, init.pages);
  const body: ReaderWrite = { ...canonical, version: 1, fileDigest: anchors.fileDigest, position: annotation.position,
    sortIndex: annotation.sortIndex, color: annotation.color || '#fff09b', note: annotation.comment || '', ...(highlightId ? { highlightId } : {}) };
  return request('save', { annotationId: annotation.id, body });
}
async function start(data: FrameInit) {
  init = data; highlights = data.highlights; anchors = data.anchors;
  await loadEngine();
  const createReader = (window as any).createReader;
  if (typeof createReader !== 'function') throw Error('El motor PDF no expone createReader.');
  reader = createReader({ type: 'pdf', hosted: true, colorScheme: 'light', data: { buf: new Uint8Array(data.buffer) }, annotations: [], sidebarOpen: false,
    bottomPlaceholderHeight: 0, title: data.title, primaryViewState: data.viewState || undefined, showAnnotations: true,
    onHostSelection: (value: PdfSelection | null) => {
      if (value) {
        if (JSON.stringify(value.annotation.position) !== JSON.stringify(selection?.annotation.position)) selectionId = crypto.randomUUID();
        selection = value;
      } else { selection = null; selectionId = null; }
      send('selection', value);
    },
    onHostSelectAnnotations: (ids: string[]) => {
      const anchor = anchors.annotations.find(a => a.annotationId === ids[0]);
      const legacy = highlights.find(h => `legacy-${h.id}` === ids[0]);
      if (anchor || legacy) send('annotationSelected', { highlightId: anchor?.highlightId ?? legacy!.id });
    },
    onSaveAnnotations: (annotations: PdfAnnotation[]) => enqueue(async () => {
      for (const annotation of annotations) {
        const old = anchors.annotations.find(a => a.annotationId === annotation.id);
        const legacy = highlights.find(h => `legacy-${h.id}` === annotation.id);
        await save(annotation, undefined, old?.highlightId ?? legacy?.id);
      }
    }),
    onDeleteAnnotations: (ids: string[]) => enqueue(async () => { for (const annotationId of ids) await request('delete', { annotationId }); }),
    onChangeViewState: (state: unknown, primary: boolean) => { if (primary) send('viewState', state); },
    onOpenLink: (url: string) => { if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer'); },
    onToggleSidebar: () => reader?.toggleSidebar?.(false), onChangeSidebarWidth: () => {}, onChangeSidebarView: () => {},
    onTextSelectionAnnotationModeChange: () => {}, onSaveCustomThemes: () => {}, onSetLightTheme: () => {}, onSetDarkTheme: () => {},
    onConfirm: () => false, onSetDataTransferAnnotations: () => {}, onToggleContextPane: () => {},
  });
  const initialized = await reader.initializedPromise;
  if (initialized === false) throw Error('No se pudo abrir este PDF.');
  const pdfDocument = document.querySelector<HTMLIFrameElement>('#primary-view > iframe')?.contentDocument;
  if (pdfDocument) {
    const style = pdfDocument.createElement('style');
    style.textContent = 'body, body #viewerContainer { background-color: #fff; }';
    pdfDocument.head.append(style);
  }
  await sync(data.highlights, data.anchors);
  send('ready', null);
}
window.addEventListener('message', event => {
  if (event.origin !== origin || event.source !== parent || !isReaderMessage(event.data, documentId, loadId)) return;
  const message = event.data;
  if (message.type === 'response') {
    const task = pending.get(message.requestId); if (!task) return;
    pending.delete(message.requestId); clearTimeout(task.timer);
    const result = message.payload as { error?: string; value?: unknown };
    if (result.error) task.reject(Error(result.error)); else task.resolve(result.value);
    return;
  }
  if (message.type === 'init') { if (!init) start(message.payload as FrameInit).catch(report); return; }
  if (!reader) return;
  const payload = message.payload as any;
  if (message.type === 'sync') enqueue(() => sync(payload.highlights, payload.anchors));
  if (message.type === 'saveSelection') enqueue(async () => {
    if (!selection || !selectionId) return;
    const packet = selection, annotationId = selectionId;
    const saved = await save({ ...packet.annotation, id: annotationId }, packet);
    reader.setAnnotations([{ ...packet.annotation, id: annotationId, color: '#fff09b', text: saved.highlight.selectedText, tags: [], comment: '', pageLabel: String(saved.highlight.page), dateCreated: new Date().toISOString(), dateModified: new Date().toISOString() }]);
    if (!knownIds.includes(annotationId)) knownIds.push(annotationId);
    reader.hostClearSelection(); send('saved', saved);
  });
  if (message.type === 'navigate') enqueue(async () => {
    const highlight = highlights.find(h => h.id === payload.highlightId);
    const anchor = anchors.annotations.find(a => a.highlightId === payload.highlightId);
    if (anchor) await reader.navigate({ position: anchor.position });
    else {
      try {
        const target = highlight ?? { startOffset: payload.startOffset, endOffset: payload.endOffset, selectedText: init.pages.map(p => p.text).join('\n\n').slice(payload.startOffset, payload.endOffset) };
        const annotation = await resolveHighlight(target as HighlightRecord);
        await reader.navigate({ position: annotation.position });
      } catch {
        const page = init.pages.find(p => payload.startOffset >= p.startOffset && payload.startOffset < p.startOffset + p.text.length)?.page ?? highlight?.page;
        if (page) await reader.navigate({ pageIndex: page - 1 });
        throw Error('Se muestra la página. Para localizar el pasaje exacto, usa la vista de texto.');
      }
    }
    reader.focusView();
  });
  if (message.type === 'command') {
    const commands: Record<string, () => void> = { zoomIn: () => reader.zoomIn(), zoomOut: () => reader.zoomOut(), fit: () => reader.zoomReset(),
      previous: () => reader.navigateToPreviousPage(), next: () => reader.navigateToNextPage(), find: () => reader.toggleFindPopup({ primary: true, open: true }),
      clear: () => reader.hostClearSelection() };
    commands[payload]?.();
  }
});
window.addEventListener('unhandledrejection', event => { report(event.reason); event.preventDefault(); });
window.addEventListener('error', event => report(event.message));
window.addEventListener('keydown', event => { if (event.key === 'Escape') { reader?.hostClearSelection(); send('selection', null); } });
// The inner view emits scroll changes; host resizing can also change popup bounds.
new ResizeObserver(() => { if (selection && reader) send('selection', reader.hostSelection()); }).observe(document.documentElement);
send('boot', null);
