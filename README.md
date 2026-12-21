# GoodPointV2

Los paquetes conservan el nombre técnico `labasad-classes`. Esta documentación
describe la infraestructura del checkout actual; las propuestas y verificaciones
históricas no sustituyen una comprobación del entorno en ejecución.

## Stack e infraestructura actual

| Área | Implementación |
| --- | --- |
| Frontend | React/React DOM 18.3.1, TS/TSX y Vite 5.4.21. |
| UI y estilos | CSS propio; componentes derivados de Figma Make/shadcn en `src/make/`, Radix Checkbox/Slot, Lucide, CVA, clsx y tailwind-merge. No hay pipeline Tailwind configurado. |
| Lectura | Zotero Reader web fijado a una revisión, integrado mediante iframe del mismo origen para PDF; HTML para TXT/MD/demo y recuperación en texto. |
| API | Node.js >=22.13, Express 5.1.0, TypeScript 5.9.3 y tsx; Zod, Multer, Helmet, CORS y límites de peticiones. |
| Persistencia | PostgreSQL con Drizzle ORM 0.44.7 y postgres.js 3.4.8. Conexión Supabase documentada; `DATABASE_URL` obligatorio, sin fallback a SQLite. |
| Archivos y extracción | Originales en `DATA_DIR/uploads` (`data/uploads` por defecto); pdfjs-dist 4.10.38 para extraer PDF y decodificación UTF-8 para TXT/MD. Sin OCR, DOCX ni XLSX. |
| Investigación | Búsqueda documental local con Nomic v1.5/Ollama; GPT OSS en Groq u Ollama y Firecrawl para investigación externa. Modo mock por defecto; preparación e índices Nomic persistentes en PostgreSQL, sin extensión vectorial. |
| Observabilidad | Langfuse/OpenTelemetry opcionales en el backend. |
| Verificación | Vitest 3.2.4, Supertest 7.1.4, PostgreSQL local aislado y scripts Playwright. SQLite/better-sqlite3 solo para importación y compatibilidad histórica. |
| Dependencias | npm con `package-lock.json` en raíz y `server/`. No hay backend FastAPI/Python, flujo Yarn ni Storybook configurados. |

`npm run build` transpila el frontend, pero no ejecuta un chequeo TypeScript de
sus tipos. `npm --prefix server run check` comprueba únicamente el servidor.
No existen scripts raíz de lint, test o Storybook.

Prototipo en React, TypeScript y Vite de la vista **Fuente / Lector PDF y subrayados**. [Referencia de Figma](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa/6_formalizacion_flujos_y_skills?node-id=166-12493).

El lector muestra un documento de ejemplo con texto seleccionable. Desde la barra superior puedes acceder al original, ocultar los paneles y añadir el pasaje seleccionado al listado. El listado y las tarjetas reutilizan componentes de Figma Make desde `src/make/`. Las anotaciones de documentos remotos se guardan en la API; los estados locales del ejemplo y los borradores permanecen durante la sesión.

El lector comparte el shell de biblioteca, paneles y Ask, con dos renderizados: PDF original mediante Zotero y texto mediante HTML. Ask envía con Enter y permite saltos de línea con Shift+Enter. Para investigar sobre una lectura de ejemplo o local, prepara su texto completo en la API y reutiliza ese documento en consultas posteriores. Las fuentes recuperadas usan la misma vista de resultados. El modo live mantiene los permisos explícitos de contexto y búsqueda web.

La instancia de trabajo es `http://localhost:5181/` y la API usa `http://127.0.0.1:8787/api`. `npm run dev` arranca ambos servicios, fija sus puertos y el origen CORS, y espera a que la API responda antes de abrir el frontend. Si un puerto está ocupado, falla sin elegir otro. Ctrl+C detiene ambos servicios. Se ha retirado el selector `VITE_USE_BACKEND`: no cambia la interfaz ni la biblioteca al arrancar.

## Desarrollo

```sh
npm ci
npm --prefix server ci
npm run build:zotero
# Con DATABASE_URL configurado y las migraciones PostgreSQL aplicadas:
npm run dev
npm run build
```

`build:zotero` requiere red en la preparación inicial e instala dependencias de
upstream en `.zotero-build/`. El build necesita sus artefactos; ver
[lector Zotero](docs/zotero-reader.md). Para preparar PostgreSQL, seguir
[migración y conexión](docs/supabase-migration.md). Las claves de proveedores
solo son necesarias en modo live. `npm run preview` sirve el frontend construido,
sin arrancar la API.

## GitHub Pages

El build genera un sitio estático en `dist/`. El workflow **Deploy to GitHub Pages** se ejecuta manualmente cuando el repositorio tiene GitHub Actions configurado como fuente de Pages.

Los workflows actuales de Pages y comprobaciones ejecutan `npm run build` sin
preparar antes el motor Zotero. Un checkout limpio requiere añadir esa preparación
o aportar los artefactos mediante un proceso explícito. Pages solo sirve el frontend;
no despliega Express ni PostgreSQL y el backend actual está limitado a loopback.

## Buscar citas dentro del documento

En modo live, la búsqueda documental usa por defecto `nomic-embed-text:v1.5` en Ollama local. Enviar una pregunta inicia la búsqueda sin pedir autorización de modelo. Se mantienen el compositor, las tarjetas, el historial, la navegación al documento y la cancelación. No hace falta seleccionar texto ni habilitar web. Las peticiones explícitas de extractos buscan en todo el documento incluso si el permiso web está activo; las preguntas contextuales con selección conservan su alcance.

El backend prepara bloques y frases sin sustituir el texto guardado y combina búsqueda semántica con un índice léxico local. Recupera hasta ocho pasajes relacionados y conserva páginas, partes y offsets originales. La relevancia selecciona candidatos; las tarjetas aparecen en orden de aparición. Preparación, índices y búsquedas completas compatibles se reutilizan tras reiniciar. La migración `0006_nomic_indexes.sql` añade únicamente tablas derivadas; no se aplica al arrancar. Docling puede interpretar el diseño PDF con modelos locales, mediante configuración explícita, sin usar su texto para las citas. No se incorpora reranking. Preparación, instalación opcional, límites y verificación: [Nomic local](docs/nomic-local.md).

Las citas usan el mismo formato y contrato de `/api/research`, con `queries` y `websources` vacíos. `/api/health` añade `localDocumentSearch` para que el frontend omita el consentimiento solo cuando el servidor dispone de este motor. La API sigue exigiendo consentimiento si el recorrido real usa investigación externa. No hay fallback automático a Groq. El modo mock sigue sin llamar a modelos. `RESEARCH_DOCUMENT_SEARCH=gpt-oss` conserva el recorrido anterior y sus permisos. Preparación y pruebas: [Nomic local](docs/nomic-local.md).

## Conexión de Ask con el backend

El frontend llama a la API Express mediante `src/api.ts`. Los contratos están implementados en `server/routes/`.
Para arrancar el frontend y el backend local juntos:

```sh
npm run dev
```

`npm run dev` fija `FRONTEND_ORIGIN=http://localhost:5181`, `PORT=8787` y la dirección de la API para el frontend. No hacen falta ajustes manuales de puertos ni de CORS.

La biblioteca y las anotaciones de documentos remotos se guardan en PostgreSQL. Ask guarda el documento preparado y las conversaciones en la API. Los borradores del campo flotante se conservan por documento durante la sesión. La investigación respeta el modo mock/live y los permisos de envío externo. SQLite se conserva como origen histórico de importación; el procedimiento y la verificación de la migración están documentados en `docs/supabase-migration.md`.

Con el backend local en modo `mock`, la comprobación de integración se ejecuta
con `node scripts/verify-backend.mjs`. Crea una carpeta de prueba única y limpia
solo sus propios registros al terminar.


## Backend local persistente (rama experimental)

Requiere Node.js 22.13+ y npm. No desplegar públicamente: es un MVP de usuario único sin autenticación.

```sh
npm ci
npm --prefix server ci
# Con DATABASE_URL configurado, migraciones aplicadas y motor Zotero preparado:
npm run dev
```

El backend se limita a 127.0.0.1:8787. El frontend debe abrirse en http://localhost:5181. El arranque conjunto mantiene estos dos puertos fijos. PostgreSQL requiere DATABASE_URL y migraciones explícitas; ver docs/supabase-migration.md. Los archivos originales se guardan en data/ (fuera de Git); realizar copias con el servidor detenido. El lector usa la misma biblioteca de ejemplo y la misma interfaz en desarrollo y en el build. Ask necesita un backend accesible desde el navegador.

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

Las llamadas de modelo admiten reintentos limitados ante errores transitorios. Groq también puede reintentar un HTTP 429 con `retry-after` numérico de hasta 30 segundos, y ciertos HTTP 413 reduciendo el presupuesto de salida si el proveedor informa un límite interpretable. Credenciales y JSON inválido no se reintentan; Firecrawl no se reintenta automáticamente. Se guardan consultas, consumo conocido, llamadas y resultado/error. Los estados persistidos siguen siendo `pending`, `completed` y `failed`; cancelación y timeout usan `RESEARCH_CANCELLED` y `RESEARCH_TIMEOUT`. Cancelar aborta llamadas pendientes sin revertir créditos consumidos. El seguimiento persistido y sus endpoints de lectura se describen en [progreso de investigaciones](docs/research-progress.md); la interfaz todavía no los muestra.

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

Cada fuente de `/api/research` y del historial conserva `title`, `url`, `excerpt`, `siteName`, `explanation` y `author`. `siteName` utiliza el nombre publicado o el dominio; `explanation` se genera a partir de la evidencia recuperada; `author` procede de metadatos y es `null` si no consta. La tabla PostgreSQL `websource` incluye estos campos desde `0001_initial.sql`; `0003_source_card_details.sql` pertenece a las migraciones SQLite históricas. Los datos se guardan y recuperan al recargar la conversación.

Al borrar un documento se eliminan sus anotaciones, preguntas, conversaciones y fuentes por cascada; el original se mueve temporalmente antes del borrado. El arranque PostgreSQL comprueba originales ausentes y los notifica en el log; no ejecuta la recuperación de `.deleting` ni el traslado de huérfanos que conserva el módulo SQLite histórico. Los PDFs escaneados sin texto conservan el original, pero no hay OCR. Los PDFs se abren en el modo lectura nativo de Zotero; el botón flotante permite ver el PDF original. La vista HTML conserva el texto extraído por página como recuperación.

### Verificación

```sh
npm --prefix server run check
npm --prefix server test
npm run build
```

Las pruebas de integración usan PostgreSQL local dedicado mediante `TEST_DATABASE_URL` y esquemas aislados. SQLite temporal se utiliza para importación y compatibilidad histórica. Se simulan proveedores y HTTP de Groq/Firecrawl para cubrir contratos, citas, permisos, límites, cancelación, timeout, persistencia, anotaciones PDF y progreso. No necesitan claves de proveedores. Ver [configuración de pruebas PostgreSQL](docs/supabase-migration.md).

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
VITE_API_BASE_URL=http://127.0.0.1:8797 npm run dev:frontend -- --port 5187
# Abrir http://localhost:5187/server/tests/browser/research.html
```

El fixture usa exclusivamente `.validation/research-browser-data`; la página crea y limpia sus propios registros. Verifica consentimiento, envío, respuesta y enlace original, recuperación del historial, resultados vacíos, citas inválidas y cancelación con conservación del borrador y registro persistido. La página termina con `ALL BROWSER TESTS PASSED`.

Para la prueba real controlada, exportar ambas claves en el entorno del proceso y ejecutar:

```sh
node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/research-live.ts
```

No lee archivos de credenciales. Si faltan las claves, informa `SKIP`; si existen, usa un documento de prueba público, una sola consulta, dos resultados como máximo, una extracción y ningún reintento. Los prompts y las citas se validan por el flujo real.

Registro histórico de la implementación inicial de investigación: se documentaron 41 pruebas, chequeo TypeScript del servidor, build y seis escenarios de navegador correctos, además de una prueba live con citas válidas. Este registro no certifica el estado actual. La integración posterior del lector y del seguimiento añade otras pruebas y requisitos; consultar sus documentos específicos y ejecutar los comandos anteriores en un entorno de prueba preparado.

### GPT-OSS local para desarrollo

El motor se selecciona con `RESEARCH_MODEL_PROVIDER=ollama` o `groq` (predeterminado).
Esta opción selecciona el generador para investigación externa. La búsqueda documental
usa Nomic local por defecto; añadir `RESEARCH_DOCUMENT_SEARCH=gpt-oss` para evaluar
la selección de extractos con GPT OSS y los permisos anteriores.
Groq recibe el esquema JSON de cada tarea como salida estructurada estricta.
Como ese modo no admite streaming, los extractos se publican al completarse cada
bloque del documento, manteniendo el progreso entre bloques.
`RESEARCH_MODE=mock` sigue sin ejecutar modelos. En modo `live`, Ollama ejecuta
`gpt-oss:20b` en `http://127.0.0.1:11434`; `OLLAMA_BASE_URL` permite otro origen HTTP
loopback. No se envían claves a Ollama ni se cambia automáticamente a Groq si falla.
Los prompts, contenido, presupuestos, validación y contratos HTTP se mantienen.
Ollama recibe esquemas JSON para planificación, síntesis y selección de pasajes;
la validación de referencias sigue activa. Las preguntas documentales sin web
devuelven extractos literales en tarjetas, también sin pedir explícitamente citas.
El modelo solo selecciona identificadores: texto, páginas y posiciones proceden
del documento guardado. Con selección se revisan sus intervalos de contexto; sin
selección se revisa el documento completo por bloques. Las peticiones explícitas
de búsqueda de pasajes mantienen la revisión de todo el documento. La búsqueda
web autorizada mantiene su flujo de investigación y fuentes externas.
Los límites de espera predeterminados son
5 minutos por llamada y 11 minutos para toda la petición con Ollama, frente a
25 segundos y 150 segundos con Groq. Las variables `RESEARCH_PROVIDER_TIMEOUT_MS`
y `RESEARCH_TIMEOUT_MS` permiten ajustarlos explícitamente (máximos locales:
10 y 15 minutos). La carga inicial del modelo cuenta dentro de estos plazos.
El adaptador usa una ventana local de 8192 tokens y serializa la inferencia;
desactiva tanto el recorte de entrada como el desplazamiento del contexto.
Ollama comprueba los tokens reales: si la petición no cabe, se muestra un error
para reducir el contexto, sin omitir texto. Las respuestas que alcanzan el límite
de salida se rechazan. La memoria y el tiempo disponibles también limitan el uso
en un M1 de 16 GB.

```sh
# Una vez instalado Ollama, mantener el servidor en otra terminal:
ollama serve
ollama pull gpt-oss:20b

# Evaluación explícita: documento sintético, web simulada y modelo local real.
# No carga archivos de credenciales, no usa bases de datos ni llama a Groq/Firecrawl.
node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/research-local.ts

# Usar el modelo local desde la aplicación:
RESEARCH_MODE=live RESEARCH_MODEL_PROVIDER=ollama npm run dev

# Usar Groq explícitamente con las credenciales ya configuradas:
RESEARCH_MODE=live RESEARCH_MODEL_PROVIDER=groq npm run dev
```

La aplicación conserva el consentimiento actual y Firecrawl para búsquedas reales:
elegir Ollama solo cambia la inferencia. Desactivar la búsqueda web evita Firecrawl.
Las fuentes simuladas existen exclusivamente en el script de evaluación y nunca
se guardan en la biblioteca de la aplicación. Los tests automáticos siguen usando
proveedores simulados; `research-local.ts` es una evaluación manual adicional.
Mantener la prueba controlada con Groq antes de publicar: los resultados y la
latencia pueden variar entre motores aunque compartan el modelo.

Archivos de la implementación inicial de investigación (registro histórico):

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

## Comprobación del lector HTML y del lector PDF

`node scripts/verify-reader.mjs` comprueba el documento confirmado, los anclajes de los subrayados, los offsets de párrafos importados y la preparación/reutilización del contexto para Ask. La prueba de navegador anterior también envía con Enter desde una lectura local y verifica respuesta y fuentes mediante proveedores simulados. Estos checks no sustituyen `npm run verify:zotero` ni la prueba específica del iframe `npm run verify:zotero:browser`; preparación y fixtures en [lector Zotero](docs/zotero-reader.md).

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
