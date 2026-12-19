import React, { useRef, useState } from "react";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";

type SelectionPopoverProps = {
  id: string;
  title: string;
  searchLabel: string;
  placeholder: string;
  emptyLabel: string;
  options: readonly { id: string; texto: string }[];
  selectedIds: readonly string[];
  onSelectionChange: (ids: string[]) => void;
  onCancel: () => void;
  onApply: (ids: string[]) => void;
  busy?: boolean;
  requireSelection?: boolean;
  error?: string;
};

/** Shared searchable checkbox selector, confirmed explicitly with Apply. */
export function SelectionPopover({ id, title, searchLabel, placeholder, emptyLabel, options,
  selectedIds, onSelectionChange, onCancel, onApply, busy = false, requireSelection = false, error,
}: SelectionPopoverProps) {
  const [busqueda, setBusqueda] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const seleccion = new Set(selectedIds);
  const normalize = (text: string) => text.toLocaleLowerCase("es").normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const resultados = options.filter(({ texto }) => normalize(texto).includes(normalize(busqueda.trim())));
  return (
          <section className="question-popover" id={id} role="dialog" aria-labelledby={`${id}-title`} aria-busy={busy}>
            <div className="popover-heading">
              <h1 id={`${id}-title`}>{title}</h1>
              <div className="search-field">
                <span className="icon-slot" aria-hidden="true">
                  <img src={`${import.meta.env.BASE_URL}assets/search.svg`} alt="" className="scale-icon" />
                </span>
                <input
                  ref={search}
                  aria-label={searchLabel}
                  placeholder={placeholder}
                  disabled={busy}
                  value={busqueda}
                  onChange={(event) => setBusqueda(event.target.value)}
                />
                {busqueda && (
                  <Button type="button" variant="ghost" size="sm" className="action clear-search" onClick={() => {
                    setBusqueda("");
                    search.current?.focus();
                  }}>
                    Limpiar
                  </Button>
                )}
              </div>
            </div>

            {resultados.length > 0 ? (
              <div className="question-list" role="group" aria-labelledby={`${id}-title`}>
                {resultados.map(({ id, texto }) => (
                  <label key={id} className="question-row">
                    <span className="checkbox-slot">
                      <Checkbox
                        className="question-check"
                        disabled={busy}
                        checked={seleccion.has(id)}
                        onCheckedChange={(checked) => onSelectionChange(checked === true ? [...seleccion, id] : [...seleccion].filter(value => value !== id))}
                      />
                    </span>
                    <span>{texto}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div className="empty-results" role="status">
                <strong>{options.length ? "Sin resultados" : emptyLabel}</strong>
                {options.length > 0 && <p>Prueba con otra búsqueda.</p>}
              </div>
            )}

            {error && <p className="lista-mensaje" role="alert">{error}</p>}
            <footer className="popover-footer">
              <p aria-live="polite">
                {seleccion.size} {seleccion.size === 1 ? "seleccionada" : "seleccionadas"}
              </p>
              <Button type="button" variant="ghost" size="sm" className="action" disabled={busy} onClick={onCancel}>
                Cancelar
              </Button>
              <Button type="button" size="sm" className="action action-primary" disabled={busy || (requireSelection && seleccion.size === 0)} onClick={() => onApply([...seleccion])}>
                {busy ? "Guardando…" : "Aplicar"}
              </Button>
            </footer>
          </section>
  );
}
