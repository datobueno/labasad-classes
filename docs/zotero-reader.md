# Viewer PDF de GoodPoint

Implementación del plan Viewer `271:4110` de Figma. Los PDFs importados se abren por defecto en el modo lectura nativo de Zotero Reader, manteniendo el shell, el composer, las preguntas, los favoritos y la exportación de GoodPoint. TXT/MD/demo conservan el lector HTML. Un botón flotante de 32 px permite alternar entre modo lectura (icono de libro) y PDF original (icono de documento). El menú de la fuente conserva el texto extraído como recuperación y los controles de navegación, zoom y búsqueda.

## Preparación

Desde la raíz, después de instalar las dependencias del proyecto:

```sh
npm run build:zotero
```

El script descarga `zotero/reader` en `.zotero-build/reader`, fija la revisión `0b70029124530423683dfd1b56ffc3b867d53b17`, inicializa los submódulos fijados e instala las dependencias de upstream con `npm ci`. Construye PDF.js para web y Zotero con Webpack. Requiere Git, npm, bash y red en la primera ejecución. No añade dependencias del motor al bundle React principal.

`scripts/patch-zotero.mjs` adapta únicamente fuentes del checkout aislado. Expone selección, posiciones y navegación al wrapper, resuelve la promesa de inicialización y permite omitir toolbar/popups de anotación duplicados. Limita la creación a subrayados y desactiva división de vista. Reaplica el parche desde las fuentes de la revisión fijada; falla si no encuentra cada punto de adaptación. No modifica bundles de terceros.

Los artefactos conservan `COPYING`, la licencia de PDF.js, la revisión de locales, los submódulos y el digest del parche en `goodpoint-manifest.json`. También incluyen el parche fuente propio. El checkout local conserva el resto de fuentes y lockfiles para reconstrucción. La compatibilidad AGPL y la entrega de las fuentes correspondientes deben resolverse antes de distribuir públicamente el producto; esta entrega no publica ni despliega nada.

Vite sirve el motor bajo `zotero-engine/` durante desarrollo y lo incluye como assets al construir. El wrapper es una segunda entrada, `zotero-reader.html`; ambas rutas funcionan con `base=./`. Si falta el motor, la carga muestra un error con recuperación a texto; el build del producto pide ejecutar `build:zotero`.

## Base de datos

Preparada la migración aditiva `0004_reader_annotations.sql` para PostgreSQL y SQLite. Se ha aplicado exclusivamente a esquemas PostgreSQL nuevos de pruebas. No se ha migrado la base compartida ni el SQLite histórico.

Para actualizar la base configurada, utilizar el procedimiento existente con `DATABASE_URL` ya establecido en el entorno:

```sh
cd server
npx tsx scripts/migrate-supabase.ts schema
```

La tabla `reader_annotations` almacena UUID GoodPoint, ID estable de anotación, documento, versión, SHA-256 del original, posición PDF y orden. El servidor calcula el digest a partir del archivo guardado y valida el que recibe del cliente. El importador SQLite acepta bases anteriores sin esta tabla y conserva las anclas si existen.

## API adicional

| Ruta bajo `/api` | Contrato |
| --- | --- |
| `GET /documents/:id/reader-annotations` | `{ fileDigest, annotations }`; devuelve las anclas compatibles con los bytes actuales. |
| `PUT /documents/:id/reader-annotations/:annotationId` | Selección canónica, `version:1`, `fileDigest`, `position`, `sortIndex`, color/nota opcionales y `highlightId` opcional para recuperar un highlight existente. Respuesta `{ highlight, readerAnnotation }`. |
| `DELETE /documents/:id/reader-annotations/:annotationId` | Elimina highlight y ancla; repetible sin error si la anotación ya se eliminó. |

El PUT bloquea el documento dentro de la transacción y utiliza identidad única por documento. La misma petición, incluso concurrente, conserva el UUID y las preguntas/favoritos existentes. Texto y geometría se guardan juntos. Los contratos previos de highlights/documentos/preguntas conservan sus formas. Reposicionar mediante el PATCH previo invalida la geometría; borrar un highlight elimina el ancla en cascada.

La geometría utiliza coordenadas PDF y `pageIndex` desde cero, con rectángulos de una página y `nextPageRects` para una segunda página consecutiva, que es el formato soportado por esta revisión. Se valida número, finitud, tamaño de payload y correspondencia con las páginas canónicas. No se guardan selecciones de más de dos páginas ni rangos ambiguos.

## Selección, persistencia y recuperación

- Iframe nuevo por documento y generación. Cada mensaje incluye versión, documento, generación y petición; se comprueban origen y ventana emisora. Las cargas HTTP se abortan al desmontar y los mensajes antiguos se descartan.
- El motor proporciona caracteres y límites por página; un mapa normalizado conserva índices originales UTF-16. Se resuelven espacios, ligaduras y guiones sin cambiar el texto guardado. Un pasaje repetido solo se acepta si el mapa completo de página desambigua su posición. El backend sigue exigiendo igualdad exacta del texto seleccionado.
- Los highlights antiguos se recuperan por sus offsets/página cuando el resultado es inequívoco y se guarda una ancla con el mismo UUID. Los demás permanecen disponibles en texto, con aviso visible; nunca se reextrae el documento para cambiar offsets.
- El composer se limita al viewport y conserva foco/borrador. Escape cierra la selección y devuelve foco al documento. Zoom/página se guardan como preferencia local por documento y digest del original.
- Los guardados fallidos conservan la operación para reintentar con la misma identidad. Una anotación nueva solo se añade desde el host tras confirmación del servidor. Las ediciones nativas pueden mostrar estado optimista del motor; el error y reintento quedan visibles en GoodPoint hasta confirmar persistencia. Los reintentos pendientes viven en la sesión: no sobreviven a cerrar la pestaña ni al cambio de documento.
- Los PDFs sin texto extraíble siguen visibles; la interfaz explica que selección/búsqueda textual no están disponibles. No hay OCR implícito.

## Verificación

```sh
npm run verify:zotero
node scripts/verify-reader.mjs
node scripts/verify-highlight-export.mjs
npm --prefix server run check
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test npm --prefix server test
npm run build -- --outDir .validation/zotero-build
```

El backend de pruebas crea y elimina esquemas aleatorios de una base PostgreSQL local dedicada. No utiliza credenciales ni datos de la base compartida.

Para el flujo de navegador, mantener estos dos procesos en terminales separadas y ejecutar la tercera orden. El script usa Playwright y Chrome instalado:

```sh
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test server/node_modules/.bin/tsx scripts/zotero-browser-server.mts
VITE_API_BASE_URL=http://127.0.0.1:8798 npm run dev:frontend -- --port 5189
npm run verify:zotero:browser
```

El fixture crea PDFs de dos columnas, sin texto y un artículo real a partir del ejemplo del repositorio. El runner comprueba selección por ratón, foco del composer, offsets exactos, guardado/recarga, navegación a página dos, recuperación de highlights antiguos, investigación, fallo/reintento, interoperabilidad con PATCH, edición/borrado nativos y anchos 1512/900/760/390 sin desbordamiento ni excepciones del navegador. Las capturas se escriben en `.validation/`.

El build upstream produce aproximadamente 3,59 MiB de JS principal y un chunk adicional de 816 KiB, además de PDF.js y recursos. Se carga solo al abrir un PDF. No se han certificado un presupuesto de memoria/latencia con documentos grandes, accesibilidad con lector de pantalla, todos los PDFs protegidos/corruptos ni selección de más de dos páginas. EPUB, TTS, OCR, sincronización Zotero y edición/exportación del binario PDF quedan fuera de esta entrega.

Verificación realizada el 19 de diciembre de 2026: 117 pruebas del servidor aprobadas, comprobación TypeScript del servidor y de los módulos nuevos del viewer, verificaciones existentes de lector/exportación y nuevo mapeo textual. El flujo de Chrome pasó tanto sobre Vite dev como sobre el build servido con `vite preview`, incluidos los callbacks nativos de color/borrado. Las migraciones se probaron en esquemas locales aislados. Los avisos de tamaño de Webpack y las directivas `use client` de Radix no impidieron construir.

## Modo lectura nativo (21 de diciembre de 2026)

El build prepara también `zotero/document-worker` fijado a `ce942b01a54c0dedc343799a0f1f1221f01cbb74`, con sus submódulos, fuentes, modelos ONNX, WASM y licencia. Requiere instalar sus dependencias la primera vez. Se verifica la igualdad de versiones SDT con el reader. Los recursos se sirven bajo `zotero-engine/document-worker/`, también en el artefacto con base relativa.

La preparación SDT ocurre localmente en un Web Worker, sin proveedores ni endpoints nuevos. Se reutiliza el paquete en memoria durante la vida del iframe. El identificador fuente del paquete usa los primeros 128 bits del digest SHA-256 del original para cumplir el formato SDT; los endpoints de anotaciones conservan el digest completo. El worker se termina al completar, fallar o abandonar el iframe; hay un límite de preparación de 120 segundos.

El modo lector conserva el PDF base para obtener caracteres y geometría. La selección de la vista SDT se convierte a coordenadas PDF y después a offsets canónicos con las mismas comprobaciones existentes. Si no puede vincularse con certeza, no se guarda. Identidad, favoritos, preguntas y contratos de persistencia permanecen iguales. La posición al regresar al PDF se recupera por página. Un fallo de preparación mantiene el PDF y permite reintentar mediante el botón de lectura o usar texto extraído.

Verificación aislada: `node scripts/verify-zotero-reading.mjs` inicia Vite en 5193 y Chrome headless, usa un PDF sintético y respuestas de persistencia simuladas; no necesita base de datos. Comprueba modo inicial SDT, selección en coordenadas PDF, mensajes de guardado, alternancia y geometría del botón en 1512/900/760/390 px. No sustituye a la prueba de persistencia real con PostgreSQL descrita arriba. Capturas en `.validation/zotero-reading*.png`.
