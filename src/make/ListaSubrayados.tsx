import React, { useId, type ComponentProps, type ReactNode } from "react";
import { Subrayado } from "./Subrayado";
import { Button } from "./components/ui/button";
import { highlightAnchorId, highlightCardId } from "../highlights";

export type EntradaSubrayado = ComponentProps<typeof Subrayado> & {
  id: string;
  aviso?: { mensaje: string; reintentar: () => void };
};

type ListaSubrayadosProps = {
  subrayados: readonly EntradaSubrayado[];
  total?: number;
  titulo?: string;
  mensajeVacio?: string;
  sourceId?: string;
  activeId?: string | null;
  onNavigate?: (id: string) => void;
  carga?: {
    etiqueta?: string;
    indicador?: boolean;
    esqueletos?: number;
    mensaje?: string;
  };
  error?: { mensaje: string; reintentar: () => void };
  volverAlLector?: () => void;
};

function Mensaje({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p className="lista-mensaje" role={error ? "alert" : "status"}>{children}</p>;
}

function Reintentar({ onClick }: { onClick: () => void }) {
  return <Button className="action" variant="ghost" size="sm" onClick={onClick}>Reintentar</Button>;
}

function Esqueleto() {
  return (
    <div className="lista-esqueleto" aria-hidden="true">
      <div className="lista-esqueleto-pagina"><span /></div>
      <div className="lista-esqueleto-cita"><span /><span /><span /></div>
    </div>
  );
}

export function ListaSubrayados({
  subrayados,
  total,
  titulo = "Subrayados",
  mensajeVacio = "Todavía no hay subrayados. Selecciona un pasaje en el lector para que aparezca aquí.",
  sourceId,
  activeId,
  onNavigate,
  carga,
  error,
  volverAlLector,
}: ListaSubrayadosProps) {
  const titleId = useId();
  const vacio = subrayados.length === 0 && !carga && !error;
  const cantidad = total ?? (vacio ? 0 : subrayados.length || undefined);

  return (
    <section className="lista-subrayados" aria-labelledby={titleId}>
      <header className="lista-cabecera">
        <h1 id={titleId}>{titulo}{cantidad !== undefined && ` · ${cantidad}`}</h1>
        {carga?.etiqueta && (
          <p role="status" className="lista-actividad">
            {carga.indicador && <img src={`${import.meta.env.BASE_URL}assets/lista-cargando.svg`} alt="" width="16" height="16" />}
            {carga.etiqueta}
          </p>
        )}
      </header>

      <div className="lista-contenido">
        {subrayados.length > 0 && (
          <ul className="lista-tarjetas" aria-label="Subrayados disponibles">
            {subrayados.map(({ id, aviso, ...tarjeta }) => (
              <li key={id} id={sourceId ? highlightCardId(sourceId, id) : undefined}>
                <Subrayado {...tarjeta} active={activeId === id}
                  anchorHref={sourceId ? `#${highlightAnchorId(sourceId, id)}` : undefined}
                  onNavigate={onNavigate ? () => onNavigate(id) : undefined} />
                {aviso && (
                  <div className="lista-respuesta">
                    <Mensaje error>{aviso.mensaje}</Mensaje>
                    <Reintentar onClick={aviso.reintentar} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {carga?.mensaje && <Mensaje>{carga.mensaje}</Mensaje>}
        {Array.from({ length: carga?.esqueletos ?? 0 }, (_, index) => <Esqueleto key={index} />)}
        {error && (
          <div className="lista-respuesta">
            <Mensaje error>{error.mensaje}</Mensaje>
            <Reintentar onClick={error.reintentar} />
          </div>
        )}
        {vacio && <Mensaje>{mensajeVacio}</Mensaje>}
        {(vacio || (error && subrayados.length === 0)) && volverAlLector && (
          <Button className="action lista-volver" variant="ghost" size="sm" onClick={volverAlLector}>
            Volver al lector
          </Button>
        )}
      </div>
    </section>
  );
}
