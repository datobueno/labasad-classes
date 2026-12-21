# Búsqueda documental local con Nomic

Nomic recupera **pasajes relacionados**, con citas del texto canónico, páginas y
rangos originales. No redacta, traduce ni valida respuestas. La relevancia decide
qué candidatos se conservan; las tarjetas se publican en **orden de aparición**.
No se incorpora reranking, por decisión del usuario.

`RESEARCH_DOCUMENT_SEARCH=nomic` selecciona esta ruta en modo live. El modo mock no
usa modelos. GPT OSS mantiene sus servicios, segmentación, prompts, permisos y
checkpoints; puede recuperarse con `RESEARCH_DOCUMENT_SEARCH=gpt-oss`. Nunca hay
fallback automático de Nomic a Groq. La investigación web conserva sus permisos.

## Preparación e índices persistentes

La migración `server/db/postgres-migrations/0006_nomic_indexes.sql` crea únicamente
datos derivados: `nomic_preparations` y `nomic_indexes`, con RLS y permisos del
servidor. No cambia documentos, anotaciones ni respuestas HTTP. Las migraciones
no se ejecutan al arrancar: aplicarlas a la base de uso requiere autorización.
El comando existente, desde `server/`, es:

```sh
npx tsx scripts/migrate-supabase.ts schema
```

La preparación conserva párrafos/bloques, frases, tipos de contenido y partes con
página y offsets UTF-16 originales. Una versión normalizada, incluida la unión de
palabras partidas por salto de línea, solo se usa para buscar. Cada cita se
reconstruye y valida desde sus partes originales; una discontinuidad conserva
sus localizaciones y se muestra con `[…]`.

El almacenamiento sigue siendo el PostgreSQL configurado por la aplicación, que puede ser remoto; «local» describe la inferencia y la recuperación, sin proveedores generativos externos.

Los PDF nuevos se preparan en segundo plano después de incorporarlos; los
existentes, cuando se necesitan. No se sustituye el texto almacenado ni se
reextraen documentos para cambiar anotaciones. Si el diseño adicional no coincide
exactamente con el texto guardado, se informa del problema sin reemplazarlo.

La preparación completa se reutiliza entre modelos de embeddings. Los índices
persisten vectores y un índice léxico invertido con frecuencias y longitudes;
no requieren pgvector ni extensiones. El índice léxico se consulta con BM25 y
apoyo de frases exactas. Las listas semántica y léxica se fusionan por rangos
recíprocos; no se exige coincidencia léxica a un candidato semántico.

Los estados `preparing`, `prepared`, `indexing`, `ready` y `failed` distinguen el
trabajo pendiente. Se retoman lotes de embeddings confirmados, nunca se busca en
un índice parcial. Fallar Ollama no impide incorporar el documento. Se guarda el
fallo y se reintenta al buscar. El cierre del servidor cancela la preparación.

Las claves incluyen documento/texto/páginas, versión de preparación, ICU,
configuración de diseño y modelo; las búsquedas añaden pregunta, selección,
alcance y versión de recuperación. Reiniciar conserva índices y resultados.
Cambiar manualmente los pesos bajo un mismo nombre/version de modelo exige
invalidar los índices correspondientes: no se comprueba su digest en Ollama.

## Diseño con Docling, opcional y local

Docling aporta bloques, orden de lectura, encabezados, pies, títulos y notas. Se
usan sus cajas para etiquetar los elementos de PDF.js que reproducen exactamente
el texto canónico. El texto generado por Docling **no es la fuente de las citas**.
Se conservan los elementos no asignados como ambiguos.

Se ha retirado la inferencia propia de diseño mediante tamaño de fuente y
sangrías PDF: PDF.js aporta geometría para el mapeo y Docling interpreta bloques.
La preparación textual sigue disponible para TXT/MD y para el modo sin Docling.
Las heurísticas de referencias bibliográficas dentro de notas se mantienen:
Docling identifica notas, pero no garantiza distinguir una referencia de una
nota explicativa. Las notas explicativas y las ambiguas siguen siendo candidatas.
Encabezados/pies, bibliografía y títulos aislados no se muestran como explicaciones.

Instalación opcional, solo con autorización, en un entorno dentro del repositorio:

```sh
python3.11 -m venv .validation/docling-py311
.validation/docling-py311/bin/python -m pip install \
  --cache-dir .validation/docling-pip-cache -r server/requirements-nomic-layout.txt
HF_HOME="$PWD/.validation/docling-cache" XDG_CACHE_HOME="$PWD/.validation/docling-cache" \
  .validation/docling-py311/bin/python -B server/services/nomic-docling.py \
  --artifacts .validation/docling-artifacts --download
```

La descarga es una operación explícita, separada. El servidor no instala ni
descarga modelos. La conversión usa los artefactos locales, modo offline,
servicios remotos desactivados y OCR desactivado para conservar el texto nativo.
La variante verificada no admite geometría de páginas rotadas: falla el mapeo
explícitamente. No añade OCR a documentos existentes.

Con la migración ya aplicada y Ollama/Nomic previamente instalados:

```sh
NOMIC_DOCLING_PYTHON="$PWD/.validation/docling-py311/bin/python" \
NOMIC_DOCLING_ARTIFACTS="$PWD/.validation/docling-artifacts" \
RESEARCH_MODE=live RESEARCH_DOCUMENT_SEARCH=nomic npm run dev
```

Sin `NOMIC_DOCLING_ARTIFACTS` se usa la preparación textual. Si se configura
Docling y falla, se informa del fallo; no se sustituye silenciosamente por otro
preparador. Los contratos públicos no añaden campos de estado de indexación:
la petición de investigación muestra su preparación/progreso y sus errores.

## Entrega progresiva

Las coincidencias literales seguras se validan y guardan individualmente desde que
está preparado el texto, mientras continúa la indexación de embeddings. Una
búsqueda que se une a la preparación iniciada al incorporar un PDF también recibe
esas tarjetas sin esperar a que termine el índice. Los resultados semánticos se
publican individualmente una vez recuperados y validados. El frontend los consulta
mediante el progreso existente y los mantiene ordenados por posición original.
No se añaden pausas artificiales ni se espera a la respuesta final del POST.

La primera preparación estructural de Docling debe terminar antes de disponer de
los bloques. La recuperación puramente semántica necesita el índice completo;
no se trata un índice parcial como completo. Las tarjetas ya publicadas permanecen
si después falla o se cancela la búsqueda, y no convierten esa búsqueda incompleta
en una entrada válida de caché. Los resultados completos guardados se validan y
publican también por tarjeta. GPT OSS conserva su entrega y orden anteriores.

## Recuperación y reutilización

- Nomic `nomic-embed-text:v1.5`, 768 dimensiones, solo HTTP loopback en Ollama,
  con `search_document:`/`search_query:`, sin credenciales ni redirecciones.
- Fragmentos de hasta 1800 bytes de texto derivado, divididos por frases y
  Unicode; lotes de ocho. Las consultas incluyen su prefijo dentro del límite
  de 1800 bytes. No se recortan silenciosamente preguntas o selecciones grandes.
- «Busca extractos de esto» con una selección usa el concepto seleccionado.
  Las preguntas específicas conservan su intención además del referente.
- Las búsquedas explícitas de extractos recorren el documento completo; las
  preguntas contextuales conservan el alcance de selección anterior.
- Hasta ocho pasajes. Umbrales semánticos del piloto anterior: 0,52 y diferencia
  máxima 0,06 respecto al mejor candidato. Son heurísticas, no probabilidades.
  Una coincidencia léxica suficiente también puede aportar candidatos.
- Índices completos en caché LRU limitada a ocho entradas y 24 MiB estimados;
  PostgreSQL conserva los datos al desalojar la caché o reiniciar.
- Una búsqueda idéntica completa compatible reutiliza resultados sin embeddings.
  Las búsquedas incompletas no cuentan como resultados completos. Los pasajes
  anteriores son candidatos adicionales, siempre junto con el índice completo.
- Pregunta, selección e IDs de subrayados se guardan antes del trabajo local y se
  conservan incluso ante error/cancelación. Los checkpoints de GPT OSS no se
  continúan con Nomic.

## Verificación

Las pruebas automáticas usan proveedores simulados y PostgreSQL local dedicado:

```sh
npm --prefix server run check
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test \
  NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" npm --prefix server test -- --silent
```

Nomic real con corpus sintético bilingüe, sin datos de biblioteca:

```sh
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" \
  node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/nomic-local.ts
```

Evaluación manual de Dagne, solo al indicar explícitamente el PDF. La conversión
se mide por separado porque se reutiliza después:

```sh
HF_HOME="$PWD/.validation/docling-cache" XDG_CACHE_HOME="$PWD/.validation/docling-cache" \
  .validation/docling-py311/bin/python -B server/services/nomic-docling.py \
  --artifacts .validation/docling-artifacts --pdf /ruta/dagne.pdf \
  --output .validation/dagne-docling.json
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" \
  node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/nomic-dagne-evaluation.ts \
  --pdf /ruta/dagne.pdf --docling .validation/dagne-docling.json \
  --output .validation/nomic-dagne-evaluation.json
```

Compara el Nomic anterior congelado **solo en pruebas**, preparación semántica,
híbrida y variante textual sin Docling. Incluye selección, paráfrasis y tema
ausente; índices nuevos/calientes y reutilización de resultados. Mide latencia,
primera tarjeta, RSS y regiones marcadas manualmente en Dagne. No constituye un
benchmark general de pertinencia ni una anotación completa de texto ajeno.

Prueba manual API completa, con una copia temporal explícita de Dagne y esquema
de pruebas aislado, nunca la base de uso:

```sh
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test \
NOMIC_DOCLING_PYTHON="$PWD/.validation/docling-py311/bin/python" \
NOMIC_DOCLING_ARTIFACTS="$PWD/.validation/docling-artifacts" \
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" \
  node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/nomic-docling-local.ts /ruta/dagne.pdf
```

Navegador real, con corpus sintético, API y PostgreSQL aislados, sin instalaciones:

```sh
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test \
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" \
  node --import ./server/node_modules/tsx/dist/loader.mjs server/tests/nomic-browser.ts
```

Nomic puede omitir explicaciones o devolver coincidencias débiles, especialmente
entre idiomas. Endurecer el umbral redujo falsos positivos en Dagne pero perdió
resultados español→inglés del corpus sintético; se mantienen los valores previos.
La interfaz no presenta los resultados como respuestas validadas ni como una
revisión exhaustiva. La literalidad se refiere al texto canónico: OCR/extracción
previos pueden seguir difiriendo del PDF visual.
