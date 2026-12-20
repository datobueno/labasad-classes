# Monitorización con Langfuse

La integración utiliza el SDK oficial JS/TS y OpenTelemetry. Solo se activa en el backend, con `RESEARCH_MODE=live` y `LANGFUSE_ENABLED=true`. Sin estas variables, o sin credenciales completas, las investigaciones funcionan sin exportar trazas. No cambia los contratos de la API ni el esquema PostgreSQL.

Configura en el entorno del proceso del servidor:

| Variable | Valor |
| --- | --- |
| `LANGFUSE_ENABLED` | `true` para activar |
| `LANGFUSE_PUBLIC_KEY` | Identificador público del proyecto Langfuse |
| `LANGFUSE_SECRET_KEY` | Clave secreta del proyecto; solo backend |
| `LANGFUSE_BASE_URL` | URL del proyecto: `https://cloud.langfuse.com` para Cloud EU, o la URL de tu instancia |

Se mantienen `GROQ_API_KEY`, `FIRECRAWL_API_KEY`, `RESEARCH_MODE=live` y el origen local del frontend. No incluyas claves en variables `VITE_*`, en Git ni en el código. Esta implementación no lee ni modifica archivos de credenciales.

Con las claves y `DATABASE_URL` ya disponibles en el entorno, y las migraciones PostgreSQL aplicadas, arranca desde la raíz:

```sh
LANGFUSE_ENABLED=true LANGFUSE_BASE_URL=https://cloud.langfuse.com RESEARCH_MODE=live FRONTEND_ORIGIN=http://localhost:5181 npm --prefix server run dev
```

Realiza una investigación en Ask concediendo los permisos existentes. En Langfuse aparecerá una traza `research`, correlacionada mediante `researchId` y `conversationId`, con:

- Dos generaciones `gpt-oss` para las llamadas de planificación y síntesis, modelo `openai/gpt-oss-20b`, parámetros y tokens de entrada/salida reportados por Groq.
- Herramientas `firecrawl.search` y `firecrawl.scrape`, con duración y cantidades de resultados o caracteres extraídos. Sin permiso web no se realizan estas llamadas.
- Uso agregado de la investigación y errores mediante códigos sanitizados, incluidos fallos del proveedor y cancelaciones.

En búsquedas de extractos del documento, la traza contiene una generación para los términos y una por cada bloque revisado (con posibles divisiones por límite de contexto). Dos revisores consumen los bloques en paralelo y conservan el orden del documento al combinar los resultados. Todas las llamadas al modelo de la instancia del proveedor comparten una cola de hasta dos peticiones HTTP simultáneas, incluidos los reintentos. La cola usa el presupuesto y reinicio de tokens de las cabeceras de Groq cuando están disponibles; tras un HTTP 429 respeta `retry-after` y reduce la concurrencia a una hasta reiniciar el servidor. Cancelar o agotar el tiempo de una investigación también retira sus llamadas pendientes. El consumo de cada generación se contabiliza por separado antes de sumarse al total. El límite es por proceso; varias instancias del servidor o aplicaciones con la misma cuota necesitan coordinación adicional. Firecrawl mantiene su ejecución y límites existentes.

No se registran preguntas, prompts, documentos, respuestas, consultas, URLs, extractos ni cabeceras de autenticación. Los IDs de investigación y conversación sí se exportan como metadatos. Los reintentos internos de Groq pertenecen a la misma generación; los tokens de intentos sin respuesta no son conocidos. Las llamadas y tokens permiten revisar uso; no se inventan costes monetarios ni créditos de Firecrawl.

El SDK envía las trazas en segundo plano. Al detener el servidor con SIGINT/SIGTERM se intenta vaciar la cola durante un máximo de cinco segundos. Una interrupción forzada puede perder trazas pendientes. Los errores de exportación no cambian los resultados de la API. El modo mock no exporta datos.

Verificación local sin claves de proveedores ni llamadas facturables. Las pruebas de integración requieren `TEST_DATABASE_URL` apuntando a PostgreSQL local dedicado:

```sh
npm --prefix server run check
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" npm --prefix server test
```

`server/tests/observability.test.ts` utiliza el SDK real de trazado y un procesador de exportación en memoria. Comprueba activación, jerarquía, tokens, propagación de errores y ausencia de contenido/credenciales. Para verificar recepción en tu proyecto hace falta configurar las variables anteriores y completar una investigación real.

Referencia: [SDK oficial de Langfuse](https://langfuse.com/docs/observability/sdk/overview). Las dependencias instaladas son SDK v6; una instancia autoalojada debe cumplir su [compatibilidad con el servidor](https://langfuse.com/docs/compatibility).
