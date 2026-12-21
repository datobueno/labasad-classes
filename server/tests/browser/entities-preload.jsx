import React, { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EntitiesPanel } from '../../../src/EntitiesPanel';
import '../../../src/make/styles.css';
import '../../../src/reader.css';
window.holdInitial = true; window.prepared = []; window.loads = []; window.located = []; window.active = 0; window.maxActive = 0;
function Fixture() {
  const [doc, setDoc] = useState('one');
  const prepare = useCallback(async mention => {
    while (window.holdInitial) await new Promise(resolve => setTimeout(resolve, 20));
    window.active++; window.maxActive = Math.max(window.maxActive, window.active);
    await new Promise(resolve => setTimeout(resolve, 150));
    window.active--; window.prepared.push(mention.id);
  }, [doc]);
  const entities = Array.from({ length: 60 }, (_, i) => ({ id: `${doc}-${i}`, name: `Entidad ${i}`, category: 'person', mentionCount: 2, mentions: [], group: 'priority' }));
  const snapshot = React.useMemo(() => ({ documentId: doc, runId: doc, entities, groupTotals: { priority: 60, secondary: 0 } }), [doc]);
  return <main style={{ width: 420, margin: 'auto' }}><button onClick={() => setDoc('two')}>Cambiar</button><div className="reader-results" style={{ height: 450 }}>
    <EntitiesPanel snapshot={snapshot} prepareLocation={prepare} onLocate={mention => window.located.push(mention.id)} loadMentions={async (id, offset, signal) => {
      window.loads.push(id); await new Promise(resolve => setTimeout(resolve, 80));
      if (signal.aborted) throw Error('aborted');
      return { runId: doc, entityId: id, total: 2, mentions: [0, 1].map(n => ({ id: `${id}-${n}`, text: 'Entidad', page: 1, startOffset: n * 10, endOffset: n * 10 + 7, context: 'Entidad' })), nextOffset: null };
    }} />
  </div></main>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
