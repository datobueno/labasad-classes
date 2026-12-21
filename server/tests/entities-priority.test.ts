import { describe, expect, it } from 'vitest';
import { bibliographyIntervals, prioritizeEntities } from '../services/entities-priority.js';

const refs = '\nReferencias bibliográficas\nSmith, J. (2020). Madrid.\nJones, A. (2021). London.\n';
function mentions(text: string, names: string[]) {
  return names.flatMap(name => [...text.matchAll(new RegExp(name, 'gu'))].map(match => ({
    id: `${name}:${match.index}`, entityId: name, text: name, category: 'place', startOffset: match.index!, endOffset: match.index! + name.length,
  })));
}
describe('entity presence priority without modifying canonical text', () => {
  it('keeps bibliography totals but only body recurrence qualifies as priority', () => {
    const text = '😀 Paris Paris Madrid.' + refs;
    const input = mentions(text, ['Paris', 'Madrid', 'London']);
    const before = JSON.stringify(input);
    expect(prioritizeEntities(text, input)).toEqual({ groupTotals: { priority: 1, secondary: 2 }, entities: [
      { id: 'Paris', name: 'Paris', category: 'place', mentionCount: 2, group: 'priority' },
      { id: 'Madrid', name: 'Madrid', category: 'place', mentionCount: 2, group: 'secondary' },
      { id: 'London', name: 'London', category: 'place', mentionCount: 1, group: 'secondary' },
    ] });
    expect(JSON.stringify(input)).toBe(before);
    for (const mention of input) expect(text.slice(mention.startOffset, mention.endOffset)).toBe(mention.text);
  });
  it('ranks distribution before frequency and accepts two mentions in one block', () => {
    const text = 'Paris '.repeat(10) + 'London ' + 'x'.repeat(2000) + 'London';
    expect(prioritizeEntities(text, mentions(text, ['Paris', 'London'])).entities.map(entity => entity.id)).toEqual(['London', 'Paris']);
  });
  it('does not promote a single body mention with many bibliographic mentions', () => {
    const text = 'Madrid Paris Paris' + refs + 'Smith, J. (2022). ' + 'Madrid '.repeat(10);
    const result = prioritizeEntities(text, mentions(text, ['Madrid', 'Paris']));
    expect(result.entities).toMatchObject([{ id: 'Paris', group: 'priority', mentionCount: 2 }, { id: 'Madrid', group: 'secondary', mentionCount: 12 }]);
  });
  it('has no priority quota and places bibliography-only recurrence after body singles', () => {
    const text = 'Paris' + refs + 'London London London';
    const result = prioritizeEntities(text, mentions(text, ['Paris', 'Madrid', 'London']));
    expect(result.groupTotals).toEqual({ priority: 0, secondary: 3 });
    expect(result.entities.map(entity => entity.id)).toEqual(['Paris', 'Madrid', 'London']);
  });
  it('counts exact UTF-16 block boundaries by mention start', () => {
    const text = 'A A' + 'x'.repeat(1995) + '😀B B';
    expect(text.indexOf('B')).toBe(2000);
    const result = prioritizeEntities(text, mentions(text, ['A', 'B']));
    expect(result.groupTotals).toEqual({ priority: 2, secondary: 0 });
    // Both are concentrated in one block; first body occurrence breaks the tie.
    expect(result.entities.map(entity => entity.id)).toEqual(['A', 'B']);
    const boundary = 'A A' + 'x'.repeat(1996) + 'B B';
    expect(prioritizeEntities(boundary, mentions(boundary, ['A', 'B'])).entities[0].id).toBe('B');
  });
  it('excludes bibliography length from body blocks and stops at appendices', () => {
    const before = 'Paris Paris Berlin' + 'x'.repeat(82);
    const bibliography = '\nReferences\nSmith, J. (2020). ' + 'x'.repeat(3000) + '\nJones, J. (2021). Book.\n';
    const text = before + bibliography + 'Appendix A\nBerlin';
    const intervals = bibliographyIntervals(text);
    expect(intervals).toEqual([{ start: before.length + 1, end: text.indexOf('Appendix') }]);
    const result = prioritizeEntities(text, mentions(text, ['Paris', 'Berlin']));
    expect(result.entities.map(entity => entity.id)).toEqual(['Paris', 'Berlin']);
    expect(result.entities.every(entity => entity.mentionCount === 2 && entity.group === 'priority')).toBe(true);
  });
  it.each(['Referencias en el texto\nMadrid Madrid', 'Referencias .... 12\nMadrid Madrid',
    'References\nIntroduction .... 2\nSmith, J. (2020). Book.\nJones, A. (2021). Book.',
    'References\n12\nSmith, J. (2020). Book.\nJones, A. (2021). Book.',
    'References\nAmbiguous prose with Madrid Madrid', 'References\nSmith, J. (2020). Madrid Madrid'])('keeps ambiguous/index headings in body: %s', text => {
    expect(bibliographyIntervals(text)).toEqual([]);
  });
  it.each(['REFERENCIAS', '  12. Referencias bibliográficas  ', 'Bibliografía:', 'IV. References'])('recognizes independent heading %s', heading => {
    const text = `Body\n${heading}\nSmith, J. (2020). Book.\nJones, A. (2021). Book.\n2. Discussion\nMadrid Madrid`;
    expect(bibliographyIntervals(text)).toHaveLength(1);
    expect(prioritizeEntities(text, mentions(text, ['Madrid'])).entities[0].group).toBe('priority');
  });
  it('keeps crossing mentions in body and does not count bibliography blocks', () => {
    const text = 'Paris' + refs;
    const start = text.indexOf('Referencias');
    const input = [{ id: 'cross', entityId: 'cross', text: text.slice(start - 2, start + 2), category: 'place', startOffset: start - 2, endOffset: start + 2 },
      { id: 'body', entityId: 'cross', text: 'Paris', category: 'place', startOffset: 0, endOffset: 5 }];
    expect(prioritizeEntities(text, input).groupTotals).toEqual({ priority: 1, secondary: 0 });
  });
  it('supports multiple confirmed intervals, CRLF and form-feed headings', () => {
    const text = 'Madrid\fReferences\r\nSmith, J. (2020). Paris.\r\nJones, A. (2021). Paris.\r\nDiscussion\r\nMadrid\n'
      + 'Bibliografía\nSmith, J. (2020). Paris.\nJones, A. (2021). Paris.\nAppendix A\nLondon';
    expect(bibliographyIntervals(text)).toHaveLength(2);
    expect(prioritizeEntities(text, mentions(text, ['Madrid', 'Paris', 'London'])).entities).toMatchObject([
      { id: 'Madrid', group: 'priority', mentionCount: 2 }, { id: 'London', group: 'secondary', mentionCount: 1 }, { id: 'Paris', group: 'secondary', mentionCount: 4 },
    ]);
  });
  it('uses stable ID ties and paginates over the whole ordering without loss', () => {
    const text = 'X'.repeat(10000);
    const input = Array.from({ length: 123 }, (_, i) => ({ id: `m${i}`, entityId: `entity${String(i).padStart(3, '0')}`,
      text: 'X', category: 'place', startOffset: i % 2, endOffset: i % 2 + 1 }));
    const result = prioritizeEntities(text, input);
    expect(prioritizeEntities(text, [...input].reverse())).toEqual(result);
    const pages = [result.entities.slice(0, 50), result.entities.slice(50, 100), result.entities.slice(100, 150)].flat();
    expect(new Set(pages.map(entity => entity.id)).size).toBe(123);
    expect(pages).toEqual(result.entities);
    expect(result.groupTotals).toEqual({ priority: 0, secondary: 123 });
    expect(prioritizeEntities('', [])).toEqual({ groupTotals: { priority: 0, secondary: 0 }, entities: [] });
  });
});
