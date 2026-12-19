import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, type FolderRecord } from "../api";
import { applyHighlightFolders, reconcileHighlightFolders, type HighlightExport } from "../highlight-export";
import { CardActions, type CardActionsProps } from "./CardActions";

type FolderSelectorProps = Pick<CardActionsProps, "favoriteValue" | "onFavoriteChange" | "defaultFavorite" | "onDelete"> & {
  source?: HighlightExport;
};

/** Data adapter only: retain the original CardActions selector and its selection behavior. */
export function FolderSelector({ source, ...actions }: FolderSelectorProps) {
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const request = useRef(0);
  const identity = JSON.stringify(source);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const generation = ++request.current;
    try {
      const [available, saved] = await Promise.all([
        api<FolderRecord[]>("/folders", "GET", undefined, signal),
        source ? reconcileHighlightFolders(source, signal) : Promise.resolve([]),
      ]);
      if (signal?.aborted || generation !== request.current) return;
      setFolders(available);
      setLinkedIds([...new Set(saved.map(document => document.folderId).filter((id): id is string => !!id && available.some(folder => folder.id === id)))]);
      setError("");
    } catch (e) {
      if (!signal?.aborted && generation === request.current) {
        setError(e instanceof Error ? e.message : "No se pudo cargar la selección de carpetas.");
      }
      throw e;
    } finally { if (!signal?.aborted && generation === request.current) setLoading(false); }
  }, [identity]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setLinkedIds([]);
    void refresh(controller.signal).catch(() => {});
    const update = () => { void refresh(controller.signal).catch(() => {}); };
    window.addEventListener("library-updated", update);
    return () => { controller.abort(); window.removeEventListener("library-updated", update); };
  }, [refresh]);

  async function apply(ids: string[]) {
    try {
      if (!source) throw Error("No están disponibles los metadatos de origen del subrayado.");
      await applyHighlightFolders(source, ids);
      await refresh();
      window.dispatchEvent(new Event("library-updated"));
      return true;
    } catch (e) {
      // A partial save is reread before retrying; existing exports are never duplicated.
      await refresh().catch(() => {});
      setError(e instanceof Error ? e.message : "No se pudo guardar el subrayado.");
      return false;
    }
  }

  return <CardActions {...actions} selectionKind="folders"
    preguntas={folders.map(folder => ({ id: folder.id, texto: folder.name }))}
    linkedQuestionIds={linkedIds} onQuestionsChange={apply}
    guardandoPreguntas={loading} selectionError={error} />;
}
