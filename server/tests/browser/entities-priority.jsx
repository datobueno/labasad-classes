import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RemoteEntitiesPanel } from '../../../src/RemoteEntitiesPanel';
import '../../../src/make/styles.css';
import '../../../src/reader.css';

function Harness() {
  const [documentId, setDocumentId] = useState('one');
  const [located, setLocated] = useState(null);
  return <main style={{ width: '100%', maxWidth: 420, background: 'white', margin: 'auto' }}>
    <button onClick={() => setDocumentId(id => id === 'one' ? 'two' : 'one')}>Cambiar documento</button>
    <output aria-label="Aparición localizada">{located?.id ?? ''}</output>
    <RemoteEntitiesPanel key={documentId} documentId={documentId} onLocate={setLocated} onClear={() => setLocated(null)} />
  </main>;
}
createRoot(document.getElementById('root')).render(<Harness />);
