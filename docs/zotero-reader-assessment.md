# Assessment: Zotero Reader en GoodPoint

> Evaluación histórica anterior a la integración. Las descripciones de carencias
> y tareas pendientes reflejan aquel momento. Para el estado implementado consultar
> [lector Zotero](zotero-reader.md); para el stack actual, [README](../README.md).

Fecha: 2026-12-19. Entregable de análisis y handoff; no implementa el lector.

Diseño: [Viewer, 271:4110](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa/6_formalizacion_flujos_y_skills?node-id=271-4110).
Upstream examinado: [zotero/reader, commit 0b70029124530423683dfd1b56ffc3b867d53b17](https://github.com/zotero/reader/tree/0b70029124530423683dfd1b56ffc3b867d53b17).

## Dictamen

Viable de forma condicionada. Recomiendo un spike PDF primero, conservando el shell, panel de subrayados y conversación de GoodPoint. Zotero aporta renderizado y anotación del original; no sustituye la biblioteca ni la persistencia ni la investigación del proyecto. No es un componente React listo para importar y tematizar con las clases existentes.

Los bloqueos de adopción son: compatibilidad de licencia; build web reproducible; puente de selección para el composer; correspondencia fiable entre posiciones Zotero y offsets actuales; restauración de anotaciones después de recargar. Ninguno está validado con una integración ejecutada en este assessment.

Para el spike propongo un documento iframe del mismo origen con build web propio e inmutable, cargado bajo demanda. Esto aísla CSS y el singleton `window._reader`. El iframe no es una frontera de seguridad por ser del mismo origen. Una comunicación tipada debe validar origen, ventana emisora, documento y generación de carga. No asumir que upstream ya expone este protocolo: el wrapper es trabajo propio.

## Evidencia del checkout

Las instrucciones suministradas describen FastAPI, Tailwind y otros directorios. Este checkout contiene React 18.3.1 + Vite 5.4.21 y estilos CSS; el servidor real es Express 5, TypeScript, Drizzle y SQLite/Postgres. No crear un backend FastAPI paralelo ni añadir Tailwind para reproducir el código generado por Figma.

| Área | Código actual | Consecuencia |
| --- | --- | --- |
| Shell y lectura | `src/main.tsx`, `src/reader.css`, `src/LibrarySidebar.tsx` | El lector muestra texto extraído en HTML; el PDF original se abre como enlace. Biblioteca y panel derecho tienen comportamiento existente. |
| Selección | `src/main.tsx` | Usa `window.getSelection()`, `Range` y atributos `data-page-offset`; no funcionará directamente dentro de otro documento/iframe o con anotaciones geométricas. |
| Contenido | `src/reader-source.ts`, `src/api.ts` | `/api/documents/:id/content` devuelve texto canónico y páginas con `startOffset`. Conservarlo como referencia de investigación. |
| Original | `server/routes/library.ts` | Existe `GET /api/documents/:id/file`, con `sendFile` y rangos habilitados. Reutilizar; verificar realmente 206/416 y cabeceras si se usa carga por rangos. |
| Extracción | `server/services/document-parser.ts` | `pdfjs-dist` 4.10.38 concatena `str`, saltos o espacios y separa páginas con `\n\n`; limita a 500 páginas y 2 millones de caracteres. |
| Anotaciones | `server/routes/annotations.ts`, `src/api.ts` | La API valida igualdad exacta `extractedText.slice(startOffset,endOffset) === selectedText`. Los cuerpos Zod son estrictos. No acepta `position`, `rects` o IDs propios de Zotero. |
| Datos | `server/db/schema.ts`, `server/db/sqlite-schema.ts` | Subrayados con texto, offsets, página, contexto, nota, color y favoritos; falta geometría PDF persistida. Preguntas enlazadas por ID de subrayado. |
| Composer e investigación | `src/ReaderComposer.tsx`, `src/AskAnything.tsx` | Ya hay borradores por fuente, bloqueo de envío, contexto seleccionado, historial y navegación a pasajes. Reutilizar. |
| Componentes | `src/make/components/ui/`, `src/make/lib/utils.ts` | Estas son las rutas reales de Button y `cn()`. |

## Lectura del diseño

| Nodo | Observado | Instrucción |
| --- | --- | --- |
| `271:3660` | Frame 1512×982; barra 52 px | Referencia de escritorio PDF. Usar altura de viewport y área central flexible. |
| `271:3665` | Sidebar compacta 48 px | Reutilizar `LibrarySidebar`; conservar expansión y navegación. |
| `271:3666` | Área 1416×898; padding exterior y separación 16 px | Un solo scroll del documento, `min-width:0`/`min-height:0`. La geometría de referencia presupone ambos paneles cerrados o compactos. |
| `271:3848` | Imagen 1366×1024 de página PDF a dos columnas | Es una referencia rasterizada, no una especificación de selección. Renderizar bytes del PDF, conservar proporción y tipografía original; no sustituir por captura o texto remaquetado. |
| `271:3668` | Composer 453×52 en x436/y319, radio 26, confirmación 44 px | Coordenadas de ejemplo. Anclar a selección real y limitar al viewport. El orden de capas lo deja cubierto por la imagen en la captura: en implementación debe verse por encima. |
| `271:3850`, `271:4020` | Segunda referencia con texto a una columna y fondo blanco | Parece lectura refluida; es una interpretación, no una transición especificada. El prototipo solo tiene hover/click del composer. No hay toggle PDF/Texto definido. |
| `271:3857` | Mismo composer | Mantener el contrato de pregunta actual. El componente maestro describe comentario opcional vacío, pero `ReaderComposer` requiere pregunta no vacía: aquí conservar la semántica de pregunta de GoodPoint. |

Propuesta para avanzar sin inventar flujos: primer alcance = PDF original con el shell del primer frame; mantener el lector HTML como fallback TXT/MD/demo y recuperación. Si se exige también lectura refluida del PDF, tratarla como segundo alcance con selector y especificación propios. El modo de lectura de Zotero actual usa SDT y `getSDTPack`: el cliente de desarrollo remite a un `document-worker` hermano, que GoodPoint no tiene. No asumir que basta con ocultar columnas mediante CSS.

## Arquitectura propuesta y trabajo del agente

1. **Spike de distribución.** Fijar SHA, submódulos y licencias; construir upstream en un checkout separado autorizado. El README genera `dev`, `web`, `zotero`; consumir `web`, no `dev` ni `zotero`. Verificar `reader.html`, JS, CSS, workers PDF, CMaps, fuentes, locales y rutas con el `base=./` actual. No copiar ni editar bundles de terceros en este repo sin resolver la regla de no tocar vendor. Proponer antes una política de artefactos reproducibles y mantenimiento del fork.
2. **Host propio.** Proponer `src/ZoteroReaderHost.tsx`, `src/zotero-reader-bridge.ts` y `src/zotero-annotations.ts`. Son nombres nuevos propuestos, no archivos existentes. Montar iframe al seleccionar un PDF remoto. Cargar bytes con `apiBase`, atender aborto/cambio de documento y errores; pasar `Uint8Array` a `window.createReader`. Esperar `initializedPromise`. Reemplazar iframe al cambiar documento si no hay teardown público suficiente en la revisión fijada. No asumir que existe `reader.destroy()`.
3. **Interfaz visual.** El shell, título dinámico, menús, sidebar y panel derecho siguen en React GoodPoint. Evitar doble toolbar y doble lista de anotaciones. Investigar opciones upstream; si hacen falta hooks o cambios de UI, aplicarlos en fuente de un fork aprobado y documentar el delta. No basar el producto en selectores internos ocultos por CSS sin una prueba de actualización.
4. **Puente propio tipado.** Definir mensajes con `version`, `documentId`, `loadId`, `requestId`, `type`, `payload`. Ejemplos propuestos: `ready`, `selectionChanged`, `annotationSelected`, `saveAnnotations`, `deleteAnnotations`, `viewStateChanged`, `error`; comandos `loadAnnotations`, `navigate`, `clearSelection`. Incluir texto, posición PDF y rectángulos de selección normalizados. Son mensajes de GoodPoint, no API upstream. La selección de los views es interna: confirmar un hook público o implementar un hook mínimo en el fork, sin sondear `_state` desde el shell.
5. **Coordenadas y foco.** Convertir rectángulos del view PDF y su iframe al viewport GoodPoint con escala, scroll, rotación y `getBoundingClientRect()`. Recordar si la posición ya está en viewport para no aplicar zoom dos veces. Recalcular en zoom, scroll, resize y apertura de paneles. Conservar selección al enfocar `ReaderComposer`; Escape cierra y devuelve foco. Ocultar cuando la selección sale del área visible. Tratar selección multilínea y multipágina.
6. **Mapeo textual.** Construir correspondencia de caracteres de la text layer a texto canónico por página; considerar ligaduras, Unicode UTF-16, guiones, espacios, columnas, saltos y texto repetido. Una normalización solo sirve para buscar si conserva mapa de vuelta a índices originales. Validar siempre la igualdad exacta exigida por API. Nunca usar `indexOf(selectedText)` global como ancla. Si es ambiguo, no guardar un rango inventado: ofrecer reintento o conservar la selección sin persistir con error visible.
7. **Persistencia y migración.** Antes de implementar escritura, proponer extensión aprobada para ancla versionada de renderizado, identificador estable/fingerprint del archivo y mapeo de ID Zotero a UUID GoodPoint. Una tabla relacionada con el highlight evita contaminar los campos existentes, pero requiere migraciones SQLite/Postgres y contrato API nuevos aprobados. Definir atomicidad de texto+geometría; evitar highlight creado sin ancla si falla la segunda petición. No enviar campos nuevos a los endpoints estrictos actuales. No reextraer documentos existentes para hacer coincidir otro PDF.js: rompería offsets guardados y pasajes de investigación.
8. **Callbacks.** Upstream tiene `onSaveAnnotations`, `onDeleteAnnotations`, `onChangeViewState` y `navigate`. Adaptarlos a la API GoodPoint. Zotero genera sus propios IDs; GoodPoint genera UUID al crear: mantener identidad persistida para no duplicar al recargar ni romper `questionIds`. Describir política de guardado, cola, errores y reintento: un reintento ciego de POST puede duplicar. Los cambios desde GoodPoint deben actualizar el motor mediante API verificada y evitar bucles de callbacks. No prometer que retornar un UUID desde `onSaveAnnotations` cambie por sí solo el ID upstream.
9. **Navegación y estado.** Clic en tarjeta -> `navigate`/ancla PDF; clic en anotación -> tarjeta y foco. Preservar favoritos, colores, notas, preguntas y exportación. Los pasajes de investigación tienen offsets, pero pueden no ser highlights: mapearlos a posiciones PDF o mostrar un fallback explícito de página/texto. Guardar zoom/página por documento como preferencia local separada del contenido; no persistir borradores o geometría solo en memoria.
10. **Compatibilidad.** PDFs escaneados siguen siendo visibles aunque `extractionStatus=no_text`; no ofrecer selección o búsqueda textual inexistente ni asumir OCR. Mantener TXT/MD/demo en lector HTML. Tratar 404, PDF protegido/corrupto, worker fallido, ancla antigua no recuperable, red caída y cambios rápidos de fuente. TTS, EPUB, snapshots, sincronización Zotero, edición de páginas y exportar anotaciones dentro del binario PDF quedan fuera del primer alcance.

## Contratos que se conservan

- `GET /api/documents/:id/content` y su texto canónico; `GET /api/documents/:id/file` para el original.
- CRUD `/api/documents/:id/highlights`, `/api/highlights/:id` y relaciones de preguntas. Conservar `selectedText`, `page`, `startOffset`, `endOffset`, `anchor`, `color`, `note`, `isFavorite`, `questionIds` y cualquier otro campo vigente.
- Si otra rama contiene `/api/highlights` y `cluster_id`, `cluster_name`, `cluster_color`, conservarlos según AGENTS; no están presentes en los contratos inspeccionados de este checkout.
- La geometría no se expresa de forma duradera con los offsets actuales. Derivarla cada vez puede servir de experimento, pero no garantiza restauración fiable: requiere demostrarlo o aprobar una extensión de persistencia.

## Drawbacks y alternativas

| Drawback | Impacto concreto | Mitigación / criterio |
| --- | --- | --- |
| AGPL-3.0 | Compatibilidad del modelo de distribución y uso en red pendiente; el nombre Zotero también tiene condiciones de marca. | Leer `COPYING` y revisar compatibilidad antes de adopción. Un iframe o mantener un fork no resuelve por sí solo la licencia. No es una conclusión jurídica sobre GoodPoint. |
| Acoplamiento a la aplicación Zotero | `window.createReader`, singleton y UI propia; no es una API React pequeña con el contrato GoodPoint. | Host aislado y adaptador con superficie mínima. Rechazar si exige depender extensamente de internals. |
| Fidelidad visual | La UI de Zotero no coincide con los dos frames; ocultar barras puede quitar acceso a zoom/páginas. | Mantener shell y ofrecer controles funcionales accesibles en menú/teclado. Contabilizar fork de UI si se necesita. |
| Dos modelos de anclaje | Geometría PDF frente a offsets del texto extraído; los dos PDF.js pueden producir texto distinto. | Mapa bidireccional, fixtures de documentos difíciles y persistencia versionada. Riesgo alto y principal coste funcional. |
| Build y mantenimiento | Webpack/Sass, submódulos PDF.js/EPUB/SDT, locales y artefactos adicionales frente al Vite actual. | Fijar revisiones y automatizar build reproducible y smoke test de actualización. No asumir `npm install zotero-reader`. |
| Lectura refluida | SDT/document-worker añade una integración adicional; la segunda referencia no define comportamiento. | Separar del MVP o mantener HTML con límites de fidelidad explícitos. |
| Peso y memoria | Motor y React incluidos en build web, páginas canvas, transferencia de PDF y posible duplicación de buffers. | Carga diferida; medir con PDF grande, DPR alto y aperturas repetidas. No se han medido KB, latencia ni RAM aquí. |
| Iframe | Selección, portales, foco, atajos y accesibilidad cruzan documentos. | Protocolo con identidad y origen verificados, pruebas de teclado y lector de pantalla. |
| Desfase de guardado | Anotaciones upstream pueden aparecer antes de confirmación de servidor. | Estado pendiente/error explícito, reconciliación e identidad estable; probar fallos y reintentos sin duplicados. |
| Anotaciones existentes | Falta geometría para highlights antiguos; reconstrucción puede ser ambigua. | Migración progresiva sin borrar datos; mostrar los no recuperables y permitir relocalización. |
| Escaneados y PDFs complejos | Un render fiel no crea texto seleccionable ni corrige orden de lectura. | Estado claro sin OCR implícito; validación con columnas, rotación, ligaduras e imágenes. |

Alternativa si el spike falla: un visor basado directamente en PDF.js bajo el shell GoodPoint puede evitar parte del fork de UI de Zotero, pero obliga a construir selección, anotaciones, navegación y accesibilidad, y tampoco elimina el problema de offsets. El backend ya usa PDF.js, pero el frontend no lo tiene instalado ni dispone de visor listo. La elección debe seguir la prueba del flujo completo, no solo una captura visual.

## Secuencia y aceptación

1. Resolver distribución/licencia y alcance PDF vs. refluido; aprobar los cambios de configuración, dependencias, vendor y contrato que hagan falta según AGENTS.
2. Spike: un PDF real con columnas -> render -> selección -> composer -> guardado -> recarga -> ancla correcta -> navegación en ambos sentidos. Registrar qué hooks faltan y si requieren fork.
3. Probar mapeo con texto repetido, ligaduras, Unicode, guiones, selección multipágina y highlights antiguos. Fallar explícitamente ante ambigüedad.
4. Integrar paneles, conversación, búsqueda de pasajes y exportación actuales. Verificar borrador conservado al fallar, sin peticiones duplicadas y sin respuestas de la fuente anterior.
5. Comparar a 1512×982 con sidebar compacta y panel cerrado; comprobar barra 52, espacio 16, sidebar 48, proporción PDF y composer 453×52 en su estado inicial. Comprobar también anchos 900/760/390, zoom y panel abierto: sin overflow del shell ni composer cortado.
6. Ejecutar `npm run build`, `node scripts/verify-reader.mjs`, `node scripts/verify-highlight-export.mjs`, `npm --prefix server run check` y `npm --prefix server test`. Añadir pruebas significativas del adaptador y de integración navegador; los scripts actuales prueban el lector HTML y no certifican Zotero.
7. Medir carga inicial, cambio de fuente y memoria tras aperturas repetidas con PDFs grandes dentro de los límites existentes. Fijar presupuesto tras medir baseline; no hay cifras verificadas en este assessment.

Definition of done: apariencia del primer frame con PDF real interactivo, datos restaurados con posición correcta, flujo de investigación y exportación conservado, fallos recuperables y cero cambios silenciosos de contrato. Si el spike no acredita selección+mapeo+persistencia, no declarar la integración terminada.

## Anotaciones vinculadas en Figma

Se añaden anotaciones de desarrollo a las capas del diseño (no hilos de conversación): ZR-01 a ZR-12. Este documento amplía sus decisiones, riesgos y criterios de aceptación.

| Código | Nodo | Tema |
| --- | --- | --- |
| ZR-01 | `271:3660` | Dictamen, arquitectura y checkout real |
| ZR-02 | `271:3662` | Barra y controles GoodPoint |
| ZR-03 | `271:3665` | Sidebar y estado de referencia |
| ZR-04 | `271:3666` | Host, build, scroll y lifecycle |
| ZR-05 | `271:3848` | PDF real, anclas y offsets |
| ZR-06 | `271:3668` | Selección, composer y foco |
| ZR-07 | `271:3660` | Persistencia, IDs y contrato |
| ZR-08 | `271:3850` | Segunda vista y SDT |
| ZR-09 | `271:3856` | Compatibilidad y fallos |
| ZR-10 | `271:3857` | Investigación y navegación |
| ZR-11 | `271:4020` | Drawbacks y decisiones de adopción |
| ZR-12 | `271:3850` | Secuencia de implementación y pruebas |

## Fuentes upstream

- [README: distribución y build](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/README.md).
- [Entrada web: createReader y singleton](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/src/index.web.js).
- [Reader: callbacks, navegación y SDT](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/src/common/reader.js).
- [Annotation manager: IDs y guardado](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/src/common/annotation-manager.js).
- [Ejemplo dev: carga binaria y callbacks](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/src/index.dev.js).
- [Worker SDT: dependencia de document-worker](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/src/worker-client.dev.js).
- [Webpack: web build y assets](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/webpack.config.js), [submódulos](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/.gitmodules), [licencia y marca](https://github.com/zotero/reader/blob/0b70029124530423683dfd1b56ffc3b867d53b17/COPYING).
