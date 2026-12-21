import React, { useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { ZoteroReaderHost } from '../../../src/ZoteroReaderHost';
import '../../../src/reader.css';
const pages = [{ page: 1, startOffset: 0, text: 'Microsoft researchers in London.' }];
function Fixture() {
  const reader = useRef(null); window.pdfHandle = reader;
  return <div style={{ height: 700 }}><ZoteroReaderHost ref={reader} documentId="synthetic" title="Synthetic" pages={pages} highlights={[]} onSelection={() => {}} onAnnotationSelected={() => {}} onSaved={() => {}} onFallback={() => {}} /></div>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
