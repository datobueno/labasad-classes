import React, { useEffect, useRef, useState } from 'react';
import { Button } from './make/components/ui/button';
import { entityCategoryNames, orderedMentions, type EntityMention, type EntitySnapshot, type EntityMentionPage } from './entities';

type Props = { snapshot: EntitySnapshot | null; onLocate: (mention: EntityMention) => void;
  prepareLocation?: (mention: EntityMention) => Promise<void>;
  loadMentions?: (entityId: string, offset: number, signal: AbortSignal) => Promise<EntityMentionPage> };

export function EntitiesPanel(props: Props) {
  const { snapshot } = props;
  // Remount for each document/run so selection cannot survive a published version change.
  return <EntityResults key={snapshot ? `${snapshot.documentId}:${snapshot.runId}` : 'unavailable'} {...props} />;
}

function EntityResults({ snapshot, onLocate, loadMentions, prepareLocation }: Props) {
  const [selection, setSelection] = useState<{ entityId: string; index: number; mention: EntityMention } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const cache = useRef(new Map<string, EntityMentionPage>());
  const retry = useRef<(() => void) | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const latest = useRef({ snapshot, loadMentions, prepareLocation }); latest.current = { snapshot, loadMentions, prepareLocation };
  const pending = useRef(new Map<string, Promise<EntityMention>>());
  const prepared = useRef(new Map<string, EntityMention>());
  const slots = useRef({ active: 0, waiting: [] as Array<() => void> });
  const controllers = useRef(new Set<AbortController>());
  const [readyRows, setReadyRows] = useState(new Set<string>());
  const [failedRows, setFailedRows] = useState(new Set<string>());
  const entity = snapshot?.entities.find(item => item.id === selection?.entityId);
  const index = selection?.index ?? -1;
  const total = entity ? entity.mentionCount ?? entity.mentions.length : 0;
  async function prepare(entityId: string, index: number): Promise<EntityMention> {
    const key = `${entityId}:${index}`;
    if (prepared.current.has(key)) return prepared.current.get(key)!;
    if (pending.current.has(key)) return pending.current.get(key)!;
    const controller = new AbortController(); controllers.current.add(controller);
    const task = (async () => {
      if (slots.current.active >= 2) await new Promise<void>(resolve => slots.current.waiting.push(resolve));
      else slots.current.active++;
      try {
      if (controller.signal.aborted) throw Error('Preparación cancelada.');
      const { snapshot, loadMentions, prepareLocation } = latest.current;
      const selected = snapshot?.entities.find(item => item.id === entityId);
      if (!selected) throw Error('Entidad no disponible.');
      let mention = orderedMentions(selected.mentions)[index];
      if (loadMentions) {
        const offset = Math.floor(index / 50) * 50, pageKey = `${entityId}:${offset}`;
        let page = cache.current.get(pageKey);
        if (!page) {
          page = await loadMentions(entityId, offset, controller.signal);
          if (controller.signal.aborted) throw Error('Preparación cancelada.');
          if (page.runId !== snapshot?.runId || page.entityId !== entityId || page.total !== selected.mentionCount) throw Error('Las entidades han cambiado. Vuelve a abrir la pestaña.');
          cache.current.set(pageKey, page);
        }
        mention = page.mentions[index - offset];
      }
      if (!mention) throw Error('No se pudo cargar esta aparición.');
      await prepareLocation?.(mention);
      if (controller.signal.aborted) throw Error('Preparación cancelada.');
      prepared.current.set(key, mention);
      return mention;
      } finally {
        const next = slots.current.waiting.shift();
        if (next) next(); else slots.current.active--;
      }
    })();
    pending.current.set(key, task);
    try { return await task; }
    finally { if (pending.current.get(key) === task) pending.current.delete(key); controllers.current.delete(controller); }
  }
  useEffect(() => {
    controllers.current.forEach(controller => controller.abort()); pending.current.clear();
    prepared.current.clear(); setReadyRows(new Set()); setFailedRows(new Set());
  }, [prepareLocation]);
  useEffect(() => {
    let disposed = false, running = 0;
    const visible = new Set<string>(), attempted = new Set<string>();
    function pump() {
      if (disposed || document.visibilityState === 'hidden') return;
      for (const id of visible) {
        if (running >= 2) break;
        if (attempted.has(id)) continue;
        attempted.add(id); running++;
        void prepare(id, 0).then(() => {
          if (!disposed) setReadyRows(previous => new Set(previous).add(id));
        }).catch(() => {
          if (!disposed) setFailedRows(previous => new Set(previous).add(id));
        }).finally(() => { running--; pump(); });
      }
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.entityId!;
        if (entry.isIntersecting) visible.add(id); else visible.delete(id);
      }
      pump();
    }, { root: container.current?.closest('.reader-results') ?? null, rootMargin: '120px 0px' });
    container.current?.querySelectorAll('[data-entity-id]').forEach(row => observer.observe(row));
    document.addEventListener('visibilitychange', pump);
    return () => { disposed = true; observer.disconnect(); document.removeEventListener('visibilitychange', pump); };
  }, [snapshot?.entities, prepareLocation]);
  useEffect(() => () => { request.current?.abort(); controllers.current.forEach(controller => controller.abort()); }, []);
  async function locate(entityId: string, index: number) {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setError(''); setBusy(true);
    try {
      const mention = prepared.current.get(`${entityId}:${index}`) ?? await prepare(entityId, index);
      if (controller.signal.aborted) return;
      setSelection({ entityId, index, mention }); onLocate(mention);
      const selected = latest.current.snapshot?.entities.find(item => item.id === entityId);
      if (index + 1 < (selected?.mentionCount ?? selected?.mentions.length ?? 0)) void prepare(entityId, index + 1).catch(() => {});
    } catch (error) {
      if (!controller.signal.aborted) {
        // A failed speculative PDF mapping must preserve the reader's page/text fallback.
        const offset = Math.floor(index / 50) * 50;
        const mention = cache.current.get(`${entityId}:${offset}`)?.mentions[index - offset];
        if (mention) { setSelection({ entityId, index, mention }); onLocate(mention); }
        else { setError(String(error)); retry.current = () => void locate(entityId, index); }
      }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  if (!snapshot) return <p className="entities-message" role="status">La extracción de entidades todavía no está disponible.</p>;
  return <div className="entities-content" ref={container}>
    {snapshot.mock && <p className="entities-message" role="status">Datos de prueba. No se ha ejecutado spaCy.</p>}
    <p className="entities-count">{snapshot.totalEntities ?? snapshot.entities.length} entidades</p>
    {busy && <p role="status">Localizando aparición…</p>}
    {error && <div role="alert"><p>{error}</p><Button type="button" variant="outline" onClick={() => retry.current?.()}>Reintentar</Button></div>}
    {(['priority', 'secondary'] as const).map(group => {
      const items = snapshot.entities.filter(item => item.group === group);
      const count = snapshot.groupTotals[group];
      const title = group === 'priority' ? 'Entidades prioritarias' : 'Entidades secundarias';
      return <section className="entities-group" key={group} aria-label={title}>
        <h3>{count} {title.toLowerCase()}</h3>
        <p className="entities-group-description">{group === 'priority' ? 'Repetidas en el texto principal' : 'Mención única en el texto o solo en bibliografía'}</p>
        {items.length > 0 && <div className="entities-table-frame"><table className="entities-table" aria-label={title}>
          <thead><tr><th scope="col">Entidad</th><th scope="col">Tipo</th><th scope="col">Menciones</th></tr></thead>
          <tbody>{items.map(item => {
            const mentions = item.mentionCount ?? item.mentions.length;
            const loading = !!(loadMentions || prepareLocation) && !readyRows.has(item.id) && !failedRows.has(item.id);
            return <tr key={item.id} data-entity-id={item.id} aria-busy={loading || undefined} data-active={entity?.id === item.id || undefined}>
              {loading ? <><th scope="row"><span className="entity-skeleton" aria-label="Cargando entidad" /></th><td><span className="entity-skeleton entity-skeleton-type" /></td><td><span className="entity-skeleton" /></td></> : <><th scope="row"><button type="button" className="entity-name" aria-pressed={entity?.id === item.id}
                title={failedRows.has(item.id) ? `${item.name} · No se pudo preparar la posición. Pulsa para reintentar o mostrar la página.` : `${item.name} · ${entityCategoryNames[item.category]}`} disabled={!mentions} onClick={() => void locate(item.id, 0)}>{item.name}</button></th>
              <td>{entityCategoryNames[item.category]}</td><td>{mentions}</td></>}
            </tr>;
          })}</tbody>
        </table></div>}
        {items.length < count && <p className="entities-group-description" role="status">{items.length} de {count} cargadas. Usa «Más entidades» para ver las restantes.</p>}
        {count === 0 && <p className="entities-group-description" role="status">No hay {title.toLowerCase()}.</p>}
      </section>;
    })}
    {entity && index >= 0 && <div className="entity-navigation" aria-label={`Apariciones de ${entity.name}`}>
      <div className="entity-navigation-controls">
        <Button type="button" variant="outline" disabled={busy || index === 0} onClick={() => void locate(entity.id, index - 1)}>Anterior</Button>
        <span role="status" aria-live="polite">{index + 1} de {total}</span>
        <Button type="button" variant="outline" disabled={busy || index === total - 1} onClick={() => void locate(entity.id, index + 1)}>Siguiente</Button>
      </div>
      <p>Página {selection!.mention.page}</p><p className="entity-context">{selection!.mention.context}</p>
    </div>}
  </div>;
}

export function EntityLoadingRows() {
  return <div className="entities-content" role="status" aria-label="Cargando entidades">
    <div className="entities-table-frame"><table className="entities-table" aria-hidden="true"><tbody>
      {[0, 1, 2].map(index => <tr key={index}><th><span className="entity-skeleton" /></th><td><span className="entity-skeleton entity-skeleton-type" /></td><td><span className="entity-skeleton" /></td></tr>)}
    </tbody></table></div>
  </div>;
}
