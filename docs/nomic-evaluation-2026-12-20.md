# Evaluación local de Nomic y Docling — 20/12/2026

Se ejecutó sobre el PDF de Dagne indicado por el usuario, con selección
`Unsupervised learning` y pregunta «busca extractos de esto». Se comparó el piloto
Nomic anterior, congelado solo para evaluación, con preparación Docling semántica,
híbrida y preparación textual sin Docling. No se usó reranker, por decisión del
usuario. GPT OSS se verificó con proveedores simulados, sin llamadas reales a Groq.

## Resultado del ejemplo

| Medida | Nomic anterior | Docling + Nomic + léxico |
|---|---:|---:|
| Tarjetas | 5 | 5 |
| Posición visible de la explicación | 1 | 2 |
| Tarjetas que mezclan explicación y referencias de página 5 | 1 | 0 |
| Tarjetas con referencias de página 5 | 2 | 0 |
| Longitud de la tarjeta explicativa | 1713 caracteres | 742 caracteres |
| Orden de aparición en el documento | No | Sí |
| Llamadas a Groq | 0 | 0 |

La explicación de página 5 queda separada de las referencias y de los párrafos
que mencionan el concepto secundariamente. La paráfrasis inglesa sobre descubrir
patrones sin datos etiquetados también recupera la explicación. No se exige la
expresión literal de la selección.

La consulta de control sobre reproducción de ballenas todavía devuelve **un
pasaje débil** con los umbrales compatibles del piloto, tanto en el anterior como
en el nuevo motor. Endurecer el corte a 0,55 lo eliminó en Dagne, pero perdió dos
casos español→inglés del corpus sintético; ese cambio se descartó. Se mantiene
0,52 con diferencia máxima de 0,06. Son heurísticas, no relevancia validada.

Las regiones de la explicación y referencias de página 5 se identificaron
manualmente. Las otras categorías de contaminación se diagnostican con la misma
preparación evaluada: no son una anotación independiente completa del PDF ni una
medición general de precisión. El orden visible sigue el documento; la relevancia
se utiliza para elegir candidatos, no para reordenar las tarjetas.

## Tiempo y memoria

Mediciones del servicio de recuperación en el Mac, con Nomic ya disponible y un
almacén aislado en memoria en el comparador. No son latencias HTTP completas ni
mediciones de PostgreSQL remoto:

| Operación | Nomic anterior | Docling + híbrido |
|---|---:|---:|
| Índice nuevo y primera búsqueda, sin conversión Docling | 3,37 s | 3,42 s |
| Consulta nueva con índice caliente | 24 ms | 22 ms |
| Búsqueda idéntica | 25 ms, reembebe consulta | 1,7 ms, reutiliza resultado |

Docling se midió por separado: **19,4 s** en la última conversión, **25,6 s** en
la primera. Su preparación se guarda y no se repite por búsqueda ni al cambiar
el modelo de embeddings compatible con esa preparación. En una incorporación
sin preparar, ese tiempo debe añadirse a la indexación.

Docling alcanzó aproximadamente **1,79 GiB de RSS** en su proceso. En el comparador,
el motor híbrido registró aproximadamente 345–380 MiB de RSS del proceso Node y
298 MiB agregados de Ollama/llama-server. El muestreo RSS no mide toda la memoria
unificada de GPU; las cifras de variantes consecutivas comparten proceso Node y
cachés del sistema, por lo que no son una comparación aislada de memoria total.

Todos los elementos textuales de PDF.js quedaron asignados a bloques Docling en
Dagne. El mapeo corrige el origen CropBox; las palabras visibles siempre proceden
de los offsets canónicos. La geometría de páginas rotadas se rechaza explícitamente.

## Verificación ejecutada

- `npm --prefix server run check`: correcto.
- Suite completa con PostgreSQL local dedicado y esquemas aislados: **253 pruebas correctas**.
- `server/tests/nomic-local.ts`: seis casos reales correctos, español/inglés,
  incluidos paráfrasis y temas ausentes en el corpus sintético.
- `server/tests/nomic-browser.ts`: navegador real correcto; envío, citas,
  navegación, historial, coexistencia con historial GPT OSS, permisos y cancelación.
- `server/tests/nomic-docling-local.ts`: API real, Docling real, Nomic real y
  PostgreSQL aislado; citas literales en orden, preparación persistente y una
  búsqueda idéntica tras reiniciar sin nuevas llamadas a embeddings. Cero
  peticiones a servicios externos.
- Build Vite correcto con salida en `.validation/nomic-hybrid-build`, sin escribir
  `dist/` ni modificar configuración. No sustituye a un typecheck frontend.
- `git diff --check`: correcto.

El comparador guarda sus resultados detallados en
`.validation/nomic-dagne-evaluation.json`. La conversión de prueba se guarda en
`.validation/dagne-docling.json`. Son artefactos locales de evaluación, no fixtures
que se ejecuten automáticamente sobre documentos de la biblioteca.

La migración `0006_nomic_indexes.sql` solo se aplicó en esquemas de pruebas.
No se migró la base habitual ni se activó Docling en su configuración. Activación
y reproducción: [Nomic local](nomic-local.md).

## Archivos de esta implementación

- Preparación y recuperación: `server/services/nomic-preparation.ts`,
  `nomic-lexical.ts`, `nomic-index-store.ts`, `semantic-document-search.ts`.
- Docling y mapeo: `server/services/nomic-docling.ts`, `nomic-docling.py`,
  `nomic-layout.ts`, `server/requirements-nomic-layout.txt`.
- Integración: `server/app.ts`, `server/services/providers.ts`,
  `server/routes/library.ts`, `server/db/schema.ts`, migración `0006_nomic_indexes.sql`.
- Interfaz: `src/AskAnything.tsx`, `src/document-search-results.ts`.
- Pruebas y comparadores: `server/tests/nomic-hybrid.test.ts`,
  `nomic-docling.test.ts`, `nomic-persistence.test.ts`, `nomic-dagne-evaluation.ts`,
  `nomic-docling-local.ts`, `nomic-v1-baseline.ts`; actualización del recuento y
  comprobación RLS en `supabase-migration.test.ts`.
- Documentación: `README.md`, `docs/nomic-local.md`,
  `docs/como-se-seleccionan-los-extractos.md` y este informe.

Se conservaron los cambios que ya estaban presentes en el árbol de trabajo.
