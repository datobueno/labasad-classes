import type { EntitySnapshot } from './entities';

// Explicit demonstration only: these names are fixtures, not a local NER substitute.
export function demoEntities(documentId: string, text: string): EntitySnapshot {
  const entities = ['Austin', 'Searle'].flatMap(name => {
    const mentions = [];
    for (let start = text.indexOf(name); start >= 0; start = text.indexOf(name, start + name.length)) {
      mentions.push({ id: `demo-${name}-${start}`, text: name, startOffset: start, endOffset: start + name.length,
        page: 1, context: text.slice(Math.max(0, start - 60), Math.min(text.length, start + name.length + 60)) });
    }
    return mentions.length ? [{ id: `demo-${name}`, name, category: 'person' as const, group: mentions.length >= 2 ? 'priority' as const : 'secondary' as const, mentions }] : [];
  });
  entities.sort((a, b) => Number(b.group === 'priority') - Number(a.group === 'priority'));
  const priority = entities.filter(entity => entity.group === 'priority').length;
  return { documentId, runId: 'demo-entities-v1', mock: true, entities, groupTotals: { priority, secondary: entities.length - priority } };
}
