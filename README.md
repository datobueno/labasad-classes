# LABASAD classes

Prototipo en React, TypeScript y Vite de la vista **Fuente / Lector PDF y subrayados**. [Referencia de Figma](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa/6_formalizacion_flujos_y_skills?node-id=166-12493).

El lector muestra un documento de ejemplo con texto seleccionable. Desde la barra superior puedes abrir el PDF, ocultar los paneles y añadir el pasaje seleccionado al listado. El listado y las tarjetas reutilizan los componentes originales de Figma Make desde `src/make/`. Los subrayados añadidos, los favoritos y los vínculos a preguntas duran hasta que se recarga la página.

El lector usa una única interfaz: título completo, secciones, colores de los subrayados y campo Ask flotante. Los documentos importados y los de ejemplo comparten el mismo renderizado. Ask envía con Enter y permite saltos de línea con Shift+Enter. Para investigar sobre una lectura de ejemplo o local, prepara su texto completo en la API y reutiliza ese documento en consultas posteriores; conserva la maquetación visible y los originales existentes. Las fuentes recuperadas usan la misma vista de resultados. El modo live mantiene los permisos explícitos de contexto y búsqueda web.

La instancia de trabajo confirmada es `http://localhost:5181/`. Se arranca con `npm run dev -- --host localhost --port 5181 --strictPort` y el backend con `FRONTEND_ORIGIN=http://localhost:5181 npm --prefix server run dev`. Se ha retirado el selector `VITE_USE_BACKEND`: no cambia la interfaz ni la biblioteca al arrancar.

## Desarrollo

```sh
npm ci
npm run dev
npm run build
```

## GitHub Pages

El build genera un sitio estático en `dist/`. El workflow **Deploy to GitHub Pages** se ejecuta manualmente cuando el repositorio tiene GitHub Actions configurado como fuente de Pages.

## Buscar citas dentro del documento

Ask reconoce preguntas de localización como «¿En qué partes habla de memoria en este documento?», «Dónde se menciona ELIZA» o «Busca extractos sobre agencia». No requiere seleccionar texto ni activar búsquedas web. En modo live requiere el consentimiento para enviar contexto a GroqCloud; esta ruta no llama a Firecrawl, incluso con el permiso web activado.

Los prompts versionados `server/prompts/document-query.md` y `server/prompts/document-extraction.md` generan hasta ocho términos/sinónimos y seleccionan hasta ocho citas. El backend busca esos términos en todo el texto extraído, sin distinguir acentos ni mayúsculas, respetando palabras completas y saltos de línea. Divide todo el texto en pasajes de hasta 1600 caracteres, conserva sus offsets y lo revisa en lotes de hasta 3200 caracteres por llamada. Si no cabe en una llamada, las siguientes reciben los bloques restantes con la misma pregunta; el usuario obtiene una sola respuesta y un único registro de investigación con el consumo acumulado. El modelo selecciona hasta ocho IDs por bloque; las citas y sus offsets se copian directamente del original y se deduplican al reunir los resultados. Un ID inexistente o una cita generada por el modelo falla con `INVALID_DOCUMENT_QUOTE` y no se guarda como respuesta. Las coincidencias literales de todo el documento se conservan además de las selecciones temáticas. Revisar todo el texto no garantiza que el modelo seleccione todas las citas pertinentes. Los lotes se procesan secuencialmente y respetan la cancelación, el timeout y los reintentos de cuota existentes; dividir peticiones no elimina el límite de tokens por minuto del proveedor. Las ubicaciones (página, párrafo y caracteres) se calculan a partir del documento, sin confiar en el modelo.

Las citas se muestran en la respuesta y se conservan en el historial; `queries` y `websources` quedan vacíos, reservados al flujo web existente. No cambian endpoints ni esquemas. La respuesta indica cuántos pasajes candidatos se encontraron y cuántos revisó GPT OSS. Es recuperación por términos y sinónimos generados, sin embeddings: puede omitir alusiones conceptuales y no garantiza todas las menciones. Las páginas y la literalidad corresponden al texto extraído; errores de OCR o extracción pueden diferir del original visual. La detección automática cubre solicitudes explícitas de localización en español e inglés; otras formulaciones siguen el flujo de investigación habitual. El modo mock explica que esta función requiere live y no simula citas de GPT OSS.

## Conexión de Ask con el backend

El frontend usa los contratos de `feature/persistent-backend` sin cambiar la API.
Para conectarlo a un backend local ya arrancado:

```sh
VITE_API_BASE_URL=http://127.0.0.1:8787 npm run dev -- --host localhost --port 5181 --strictPort
```

El backend debe permitir `FRONTEND_ORIGIN=http://localhost:5181`. Las variables se pasan al proceso; no hace falta crear archivos de entorno.

La biblioteca, las importaciones TXT/MD, los subrayados, colores, notas y vínculos de la interfaz confirmada mantienen su comportamiento durante la sesión. Ask guarda en la API el documento preparado y las conversaciones. Los borradores del campo flotante se conservan por documento durante la sesión. La investigación respeta el modo mock/live y los permisos de envío externo. Los datos anteriores de SQLite y los archivos originales se conservan; no se han migrado ni borrado.

Con el backend local en modo `mock`, la comprobación de integración se ejecuta
con `node scripts/verify-backend.mjs`. Crea una carpeta de prueba única y limpia
solo sus propios registros al terminar.


## Backend local persistente (rama experimental)

Requiere Node.js 22.13+ y npm. No desplegar públicamente: es un MVP de usuario único sin autenticación.

```sh
npm ci
npm --prefix server install
cp server/.env.example server/.env
cp .env.example .env
FRONTEND_ORIGIN=http://localhost:5181 npm --prefix server run dev
# En otra terminal:
npm run dev -- --host localhost --port 5181 --strictPort
```

El backend se limita a 127.0.0.1:8787. El frontend debe abrirse en http://localhost:5181. Ajustar FRONTEND_ORIGIN si se cambia el origen local. Las migraciones SQL se aplican al arrancar. La base SQLite y archivos se guardan en data/ (fuera de Git); realizar copias con el servidor detenido. El lector usa la misma biblioteca de ejemplo y la misma interfaz en desarrollo y en el build. Ask necesita un backend accesible desde el navegador.

### Investigación

Monitorización opcional de GPT-OSS y Firecrawl: [configurar Langfuse](server/LANGFUSE.md).

El modo mock es el predeterminado: no realiza llamadas externas ni inventa fuentes. Para habilitar llamadas reales, el proceso del backend necesita RESEARCH_MODE=live, GROQ_API_KEY y FIRECRAWL_API_KEY. Cada investigación conserva el consentimiento de envío a GroqCloud y el permiso separado para buscar en Firecrawl. En la ruta web, el modelo recibe la pregunta, el texto resaltado y sus párrafos de contexto, junto con los metadatos del documento; no recibe el resto del documento, otros subrayados ni el historial reciente. En la ruta de localización documental recibe la pregunta y la selección para generar términos, y después los pasajes candidatos del documento activo para extraer citas literales. Firecrawl recibe únicamente consultas públicas generadas y URLs públicas. El filtro heurístico de consultas no garantiza anonimización.

El flujo de búsqueda web usa exactamente dos etapas de GPT-OSS: generación de consultas y síntesis con evidencias. La selección de hasta cinco fuentes se resuelve de forma determinista con la suma del rango recíproco de los resultados. Se deduplican URLs sin fragmentos, parámetros de seguimiento ni barras finales. Una extracción fallida puede utilizar el extracto real del buscador, indicando esa limitación. Una cuota agotada detiene nuevas extracciones. Si falla la búsqueda, la petición falla y no se guarda una respuesta inventada.

Los prompts se cargan automáticamente como mensajes de sistema desde [query-generation.md](server/prompts/query-generation.md) y [response-synthesis.md](server/prompts/response-synthesis.md). Se resuelven respecto al módulo, independientemente del directorio de ejecución; cada archivo tiene una versión explícita y el cargador calcula su hash. Se pueden editar y versionar en Git sin modificar el frontend. El JSON del usuario contiene exclusivamente los datos de contexto. El orquestador existente en `server/agents/research.ts` coordina los servicios de contexto, generación de consultas, búsqueda y síntesis; no se añade otro LLM, Agent, MCP, framework agéntico ni RAG.

Para términos o expresiones de hasta cinco palabras y 100 caracteres, sin saltos de línea, el backend busca coincidencias completas sin distinguir mayúsculas y adjunta los párrafos de las tres primeras apariciones en orden de lectura. Cuenta apariciones, no párrafos: si varias están en un mismo párrafo, este se envía una sola vez. No se incluyen párrafos adicionales por apariciones posteriores. Los párrafos completos pueden contener otras menciones del término. `coverage.ranges` identifica los intervalos enviados; los contadores de apariciones y las advertencias indican las omisiones. Las selecciones largas mantienen el párrafo completo de la selección activa o del primer subrayado elegido. Los saltos de línea simples dentro del párrafo se conservan; una selección que cruza varios párrafos incluye esos párrafos completos. Sin selección ni subrayado, no se envía texto del documento. La cobertura exacta y las omisiones se envían al modelo y se añaden a la respuesta persistida: no se recorta contenido silenciosamente. Antes de llamar al modelo se comprueba un límite conservador de tokens basado en bytes UTF-8, sin instalar un tokenizador. Si el conjunto excede ese límite, devuelve `CONTEXT_LIMIT`, conservando el borrador.

Las citas externas deben usar `[1]`, `[2]`, etc., según el orden de las fuentes devueltas y guardadas. Se validan contra las evidencias recuperadas y contra el campo estructurado `citations`; se rechazan fuentes inexistentes, citas discordantes, enlaces inventados y respuestas sin citas cuando hay evidencias externas. Esta validación comprueba la integridad de las referencias, no demuestra por sí sola la veracidad semántica de cada afirmación. Sin evidencia utilizable se indica expresamente.

Los límites se configuran mediante variables del proceso; no hace falta cambiar archivos de configuración:

| Variable | Predeterminado | Máximo |
| --- | ---: | ---: |
| `RESEARCH_MAX_QUERIES` | 3 | 3 |
| `RESEARCH_RESULTS_PER_QUERY` | 10 | 10 |
| `RESEARCH_MAX_SCRAPES` | 5 | 5 (admite 0) |
| `RESEARCH_DOCUMENT_CHARS` | 32000 | 64000 |
| `RESEARCH_HIGHLIGHT_CHARS` | 8000 | 16000 |
| `RESEARCH_HISTORY_CHARS` | 8000 | 16000 |
| `RESEARCH_SOURCE_CHARS` | 7000 | 10000 |
| `RESEARCH_MAX_INPUT_TOKENS` | 100000 | 120000 |
| `RESEARCH_MAX_OUTPUT_TOKENS` | 4096 | 8192 |
| `RESEARCH_PROVIDER_TIMEOUT_MS` | 25000 | 60000 |
| `RESEARCH_TIMEOUT_MS` | 150000 | 300000 |
| `RESEARCH_RETRIES` | 1 | 2 (admite 0) |

Solo las llamadas de modelo con errores transitorios se reintentan; no se reintentan errores de cuota, credenciales ni JSON inválido. Firecrawl no se reintenta automáticamente para respetar el máximo de búsquedas/extracciones facturables. Por petición se guardan las consultas, tokens reportados por el proveedor, llamadas de búsqueda/extracción y el resultado o código de error. Los tokens consumidos por una llamada sin respuesta no son conocidos. Se mantienen los estados existentes `pending`, `completed`, `failed`; la cancelación queda como `failed` con `RESEARCH_CANCELLED` y el timeout con `RESEARCH_TIMEOUT`. Cancelar aborta las llamadas HTTP pendientes; no revierte créditos ya consumidos. No se modifican los contratos de endpoints ni el esquema SQLite.

### API

La importación por arrastre admite inserción antes o después de un documento y guarda el orden en PostgreSQL. Contrato y migración necesaria: [orden de documentos](docs/document-order.md).

Todas las mutaciones requieren X-Local-Client: labasad. El header es protección local adicional, no autenticación. Entradas JSON excepto POST /api/documents (multipart, campo file, opcionales title/authors/folderId). Respuestas JSON, 201 creación, 204 eliminación o vínculo, 400 validación, 403 origen/consentimiento, 404 recurso, 409 conflicto, 413 tamaño, 422 extracción, 429 cuota/límite, 502/504 proveedor. Errores: {error:{code,message}}.

- GET /api/health
- GET, POST /api/folders; PATCH, DELETE /api/folders/:id. Campos name,parentId; solo se eliminan carpetas vacías.
- GET, POST /api/documents; GET, PATCH, DELETE /api/documents/:id; GET /api/documents/:id/file y /content. PATCH title,authors,folderId. File soporta Range.
- GET, POST /api/documents/:id/highlights; PATCH, DELETE /api/highlights/:id. POST selectedText,startOffset,endOffset,page opcional,color,note,isFavorite; PATCH admite también questionIds. Offsets UTF-16 sobre texto canónico devuelto en /content.
- GET, POST /api/documents/:id/questions; PATCH, DELETE /api/questions/:id. Campo content.
- PUT, DELETE /api/highlights/:id/questions/:questionId.
- GET, POST /api/documents/:id/conversations; GET /api/conversations/:id/messages.
- POST /api/research: question,documentId,conversationId opcional,selectedText,highlightIds,allowExternal,allowWeb. Devuelve status,mode,conversationId,answer,queries,websources,usage.

Cada fuente de `/api/research` y del historial conserva `title`, `url` y `excerpt`, y añade `siteName`, `explanation` y `author`. `siteName` usa el nombre publicado por la página o, si no consta, su dominio; enlaza a `url` en la tarjeta. `explanation` contiene una explicación breve de su relación con la pregunta, generada en la síntesis existente y basada en el extracto recuperado. `author` procede de los metadatos de la página y es `null` si no consta un nombre; no lo inventa el modelo. La migración `0003_source_card_details.sql` añade columnas sin borrar fuentes anteriores. En registros anteriores los campos nuevos quedan en `null`; la interfaz utiliza el dominio y el extracto existentes y omite el autor. Los datos se guardan y recuperan al recargar la conversación.

Al borrar un documento se eliminan sus anotaciones, preguntas, conversaciones y fuentes por cascada. El archivo se mueve temporalmente antes del borrado. Al arrancar se restauran archivos .deleting asociados a filas existentes y se trasladan los archivos huérfanos reconocidos a data/recovery, sin eliminarlos. Los originales ausentes se notifican en el log; recuperar desde copia de seguridad. Los PDFs escaneados sin texto conservan el original; no hay OCR. El lector usa texto extraído por página y enlace al PDF original, no reconstruye el layout gráfico.

### Verificación

```sh
npm --prefix server run check
npm --prefix server test
npm run build
```

Las pruebas usan SQLite temporal y proveedores simulados, además de mocks de HTTP para los clientes reales de Groq/Firecrawl. Cubren prompts, contexto y cobertura, consultas estructuradas, permisos, límites, deduplicación, síntesis, citas, errores, timeout, desconexión del cliente, liberación del bloqueo de conversación y persistencia tras reiniciar. No necesitan claves ni paquetes nuevos.

Para mantener los temporales dentro del repositorio y evitar rutas ocultas que Express no sirve en la prueba de Range:

```sh
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" npm --prefix server test
npm --prefix server run check
npm run build -- --outDir .validation/research-build
```

La prueba de navegador ejecuta automáticamente el componente real `AskAnything` y su compositor contra un backend aislado con proveedores simulados. Abrir la URL solo una vez por ejecución para no agotar el límite existente de seis investigaciones por minuto:

```sh
# Terminal 1, desde la raíz:
node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/research-browser-server.ts
# Terminal 2:
VITE_API_BASE_URL=http://127.0.0.1:8797 npm run dev -- --host localhost --port 5187 --strictPort
# Abrir http://localhost:5187/server/tests/browser/research.html
```

El fixture usa exclusivamente `.validation/research-browser-data`; la página crea y limpia sus propios registros. Verifica consentimiento, envío, respuesta y enlace original, recuperación del historial, resultados vacíos, citas inválidas y cancelación con conservación del borrador y registro persistido. La página termina con `ALL BROWSER TESTS PASSED`.

Para la prueba real controlada, exportar ambas claves en el entorno del proceso y ejecutar:

```sh
node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/research-live.ts
```

No lee archivos de credenciales. Si faltan las claves, informa `SKIP`; si existen, usa un documento de prueba público, una sola consulta, dos resultados como máximo, una extracción y ningún reintento. Los prompts y las citas se validan por el flujo real.

Verificación realizada: 41 pruebas automatizadas correctas, chequeo TypeScript y build correctos; los seis escenarios del navegador terminaron en `ALL BROWSER TESTS PASSED`. Tras configurar las claves se completó también la prueba real GPT-OSS → Firecrawl → GPT-OSS con citas válidas: una consulta, dos fuentes, una extracción, 2002 tokens de entrada y 221 de salida. Se ejecutó desde la raíz con `node --env-file=server/.env --import ./server/node_modules/tsx/dist/loader.mjs server/tests/research-live.ts`, sin mostrar las claves. No se ha realizado cotejo visual pixel-perfect; se conserva el diseño y los componentes existentes.

Archivos de esta implementación:

- Backend existente: `server/agents/research.ts`, `server/routes/research.ts`, `server/services/providers.ts`.
- Servicios nuevos: `server/services/research-context.ts`, `prompts.ts`, `query-generator.ts`, `search-executor.ts`, `response-generator.ts`, `research-limits.ts`.
- Prompts: `server/prompts/query-generation.md`, `server/prompts/response-synthesis.md`.
- Frontend: `src/AskAnything.tsx`, `src/api.ts`. Se conservan las modificaciones locales previas y no se cambia CSS.
- Pruebas: `server/tests/research.test.ts`, `providers.test.ts`, `research-api.test.ts`, `research-fixtures.ts`, `research-live.ts`, `research-browser-server.ts`, `browser/research.html`, `browser/research.jsx`.
- Documentación: `README.md`. No se cambian dependencias, configuración, migraciones ni contratos de API.

### Contratos externos revisados

- https://console.groq.com/docs/model/openai/gpt-oss-20b
- https://console.groq.com/docs/structured-outputs
- https://docs.firecrawl.dev/features/search
- https://docs.firecrawl.dev/features/scrape

La privacidad de las consultas generadas no se puede garantizar mediante filtros heurísticos. No usar con información confidencial ni exponer el puerto fuera de loopback. Las llamadas reales requieren claves y consentimiento explícito.

## Comprobación del lector unificado

`node scripts/verify-reader.mjs` comprueba el documento confirmado, los anclajes de los subrayados, los offsets de párrafos importados y la preparación/reutilización del contexto para Ask. La prueba de navegador anterior también envía con Enter desde una lectura local y verifica respuesta y fuentes mediante proveedores simulados.

## Estado inicial del walkthrough

La biblioteca de bienvenida y sus seis subrayados proceden de `src/walkthrough.json`.
Incluye Investigación, Proyectos, Referencias, Archivo y Recursos, con lecturas
y ejemplos de favoritos, notas y preguntas vinculadas. Los pasajes se corresponden
con el texto del documento de ejemplo. En la rama del backend, el arranque añade
estos datos una sola vez y conserva los documentos existentes. Un marcador en
`data/walkthrough-v1.json` evita recrearlos después de editarlos o eliminarlos.
Sin un último documento abierto, se muestra Material de lectura.

### Entidad de fuentes web

La tabla PostgreSQL `websource` guarda las fuentes web vinculadas a `research.id` mediante `research_id`. Las colecciones de fuentes en `POST /api/research` y en el historial `GET /api/conversations/:id/messages` se llaman `websources`; el frontend utiliza `WebSourceRecord`. La migración `0002_rename_sources_to_websource.sql` conserva filas, claves, índices, relaciones y RLS. El nombre `sources` permanece únicamente en las migraciones históricas, el lector de SQLite antiguo y el contrato externo de Firecrawl.
