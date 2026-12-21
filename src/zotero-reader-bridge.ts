import type { HighlightRecord, Page } from './api';

export type PdfPosition = { pageIndex: number; rects: number[][]; nextPageRects?: number[][] };
export type ReaderLocation = { startOffset: number; endOffset: number; text: string };
export type ReaderAnchor = { highlightId: string; documentId: string; annotationId: string; version: 1; fileDigest: string; position: PdfPosition; sortIndex: string };
export type ReaderAnchorList = { fileDigest: string; annotations: ReaderAnchor[] };
export type PdfAnnotation = { id?: string; type: string; text: string; comment?: string; color: string; position: PdfPosition; sortIndex: string; pageLabel?: string };
export type PdfSegment = { pageIndex: number; chars: string[]; start: number; end: number };
export type PdfSelection = { segments: PdfSegment[]; annotation: PdfAnnotation; rect: number[] };
export type CanonicalSelection = { selectedText: string; startOffset: number; endOffset: number; page: number };
export type FrameInit = { buffer: ArrayBuffer; pages: Page[]; highlights: HighlightRecord[]; anchors: ReaderAnchorList; viewState: unknown; title: string };
export type ReaderWrite = CanonicalSelection & { version: 1; fileDigest: string; highlightId?: string; position: PdfPosition; sortIndex: string; color?: string; note?: string };
export type ReaderMessage = { channel: 'goodpoint-zotero'; version: 1; documentId: string; loadId: string; requestId: string; type: string; payload: unknown };

export function isReaderMessage(value: unknown, documentId: string, loadId: string): value is ReaderMessage {
  if (!value || typeof value !== 'object') return false;
  const m = value as ReaderMessage;
  return m.channel === 'goodpoint-zotero' && m.version === 1 && m.documentId === documentId && m.loadId === loadId
    && typeof m.type === 'string' && typeof m.requestId === 'string' && m.requestId.length <= 100;
}
export function readerMessage(documentId: string, loadId: string, type: string, payload: unknown, requestId: string = crypto.randomUUID()): ReaderMessage {
  return { channel: 'goodpoint-zotero', version: 1, documentId, loadId, requestId, type, payload };
}
