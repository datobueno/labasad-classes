// Reader view model and compatible paginated entity HTTP contract.
export type EntityCategory = 'person' | 'organization' | 'place';
export type EntityMention = { id: string; text: string; startOffset: number; endOffset: number; page: number; context: string };
export type EntityGroup = 'priority' | 'secondary';
export type EntityGroupTotals = Record<EntityGroup, number>;
export type DocumentEntity = { id: string; name: string; category: EntityCategory; mentions: EntityMention[]; mentionCount?: number; group: EntityGroup };
export type EntitySnapshot = { documentId: string; runId: string; entities: DocumentEntity[]; mock?: boolean; totalEntities?: number; groupTotals: EntityGroupTotals };
export type EntityStatus = { runId: string | null; state: 'not_analyzed' | 'pending' | 'processing' | 'completed' | 'skipped' | 'failed';
  completedChars: number; totalChars: number; reason: string | null; missingPages: number[]; mock: boolean };
export type EntityMentionPage = { runId: string; entityId: string; total: number; mentions: EntityMention[]; nextOffset: number | null };
export type EntityPage = { runId: string; total: number; groupTotals: EntityGroupTotals; entities: Omit<DocumentEntity, 'mentions'>[]; nextOffset: number | null };
export const entityCategoryNames: Record<EntityCategory, string> = { person: 'Persona', organization: 'Organización', place: 'Lugar' };

export function orderedMentions(mentions: EntityMention[]) {
  return [...mentions].sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset || a.id.localeCompare(b.id));
}

export function validMention(mention: EntityMention, text: string) {
  return Number.isInteger(mention.startOffset) && Number.isInteger(mention.endOffset)
    && mention.startOffset >= 0 && mention.endOffset > mention.startOffset
    && mention.text.length > 0 && text.slice(mention.startOffset, mention.endOffset) === mention.text;
}
