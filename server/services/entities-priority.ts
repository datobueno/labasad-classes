// Derived read model only: all offsets remain in the original UTF-16 text.
export const presenceBlockSize = 2000;
type Interval = { start: number; end: number };
type Mention = { id: string; entityId: string; text: string; category: string; startOffset: number; endOffset: number };
const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const normalized = (line: string) => line.normalize('NFKC').trim().replace(/\s+/gu, ' ');
const bibliographyHeading = /^(?:(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+)?(?:referencias(?: bibliográficas)?|bibliografía|references)\s*:?$/iu;
const sectionHeading = /^(?:(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+[^\d,;]{2,100}|(?:apéndice|apéndices|anexo|anexos|appendix|appendices|annex|annexes|agradecimientos|acknowledg(?:e)?ments|supplementary (?:material|information))\b.*)$/iu;
const plainSectionHeading = /^(?:introducción|introduction|métodos|methods|resultados|results|discusión|discussion|conclusiones|conclusions?|financiación|funding|notas|notes)\s*:?$/iu;
const referenceEntry = (line: string) => /(?:\b(?:18|19|20)\d{2}[a-z]?\b|\bdoi\s*:|https?:\/\/doi\.org\/)/iu.test(line)
  && /^(?:\[\d+\]|\d+\.\s|[\p{L}][\p{L}\p{M}'’ -]*[,，])/u.test(line);

export function bibliographyIntervals(text: string): Interval[] {
  const lines = [...text.matchAll(/[^\n\f]+|[\n\f]/gu)].filter(match => match[0] !== '\n' && match[0] !== '\f')
    .map(match => ({ start: match.index!, text: normalized(match[0]) }));
  const result: Interval[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!bibliographyHeading.test(lines[i].text)) continue;
    let end = text.length, entries = 0, nonempty = 0;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (bibliographyHeading.test(line.text) || (!referenceEntry(line.text) && (sectionHeading.test(line.text) || plainSectionHeading.test(line.text)))) { end = line.start; break; }
      if (!line.text) continue;
      // Dotted leaders and trailing page numbers identify an index, not a reference section.
      if (/\.{2,}\s*\d+\s*$/u.test(line.text) || (nonempty === 0 && /^\d+$/u.test(line.text))) { entries = 0; break; }
      nonempty++;
      if (referenceEntry(line.text)) entries++;
      // Require reference evidence near the heading; ambiguous text stays in the body.
      if (nonempty === 16 && entries < 2) break;
    }
    if (entries >= 2) result.push({ start: lines[i].start, end });
  }
  return result;
}

export function prioritizeEntities(text: string, mentions: Mention[]) {
  const intervals = bibliographyIntervals(text);
  const groups = new Map<string, { id: string; name: string; category: string; mentionCount: number;
    bodyCount: number; blocks: Set<number>; firstBody: number; first: Mention }>();
  for (const mention of mentions) {
    let entity = groups.get(mention.entityId);
    if (!entity) {
      entity = { id: mention.entityId, name: mention.text, category: mention.category, mentionCount: 0,
        bodyCount: 0, blocks: new Set(), firstBody: Infinity, first: mention };
      groups.set(mention.entityId, entity);
    }
    entity.mentionCount++;
    const first = entity.first;
    if (mention.startOffset < first.startOffset || (mention.startOffset === first.startOffset
      && (mention.endOffset < first.endOffset || (mention.endOffset === first.endOffset && compareId(mention.id, first.id) < 0)))) {
      entity.first = mention; entity.name = mention.text;
    }
    if (intervals.some(range => mention.startOffset >= range.start && mention.endOffset <= range.end)) continue;
    const excluded = intervals.reduce((sum, range) => sum + Math.max(0, Math.min(mention.startOffset, range.end) - range.start), 0);
    entity.bodyCount++;
    entity.firstBody = Math.min(entity.firstBody, mention.startOffset);
    entity.blocks.add(Math.floor((mention.startOffset - excluded) / presenceBlockSize));
  }
  const sorted = [...groups.values()].sort((a, b) => {
    const priorityA = a.bodyCount >= 2, priorityB = b.bodyCount >= 2;
    if (priorityA !== priorityB) return priorityA ? -1 : 1;
    if (priorityA) return b.blocks.size - a.blocks.size || b.bodyCount - a.bodyCount || a.firstBody - b.firstBody || compareId(a.id, b.id);
    return Number(b.bodyCount > 0) - Number(a.bodyCount > 0)
      || (a.bodyCount ? a.firstBody - b.firstBody : a.first.startOffset - b.first.startOffset) || compareId(a.id, b.id);
  });
  const priority = sorted.filter(entity => entity.bodyCount >= 2).length;
  return { groupTotals: { priority, secondary: sorted.length - priority }, entities: sorted.map(entity => ({
    id: entity.id, name: entity.name, category: entity.category, mentionCount: entity.mentionCount,
    group: entity.bodyCount >= 2 ? 'priority' as const : 'secondary' as const,
  })) };
}
