# Seguimiento técnico de investigaciones

El backend guarda el seguimiento en `research_progress`, separado de los contratos existentes de mensajes, consumo y `POST /api/research`. No hay cambios en la interfaz. El POST conserva su respuesta síncrona y la cancelación al desconectar el cliente.

## Activación

Aplicar las migraciones PostgreSQL con el comando existente antes de arrancar la versión actualizada. Usar `DATABASE_URL` del entorno del servidor, sin imprimir credenciales:

```sh
cd server
node --import tsx scripts/migrate-supabase.ts schema
npm start
```

La migración `0005_research_progress.sql` añade la tabla y un índice para investigaciones pendientes; habilita RLS y revoca el acceso de los roles del navegador. No modifica los registros existentes durante la migración. El backend reconcilia posteriormente las investigaciones interrumpidas. No hay migración de SQLite porque solo se conserva como formato histórico de importación.

## Endpoints de lectura

- `GET /api/conversations/:id/research`: descubre los IDs y el progreso de las investigaciones de una conversación, incluidas las que todavía están ejecutando su POST.
- `GET /api/research/:id`: consulta una investigación concreta.

Conservan las restricciones de host/origen del backend local y responden con `Cache-Control: no-store`. Se pueden consultar cada 2–3 segundos; las lecturas no consumen el límite de seis creaciones de investigaciones por minuto. Sigue vigente el límite general de la API. Una conversación nueva puede crearse primero mediante el endpoint existente, o descubrirse en la lista de conversaciones del documento.

Cada investigación expone `id`, `conversationId`, `status`, `error`, `usage`, `updatedAt`, `progress`, `health` y `serverTime`. `usage` sigue siendo el consumo final guardado por el flujo existente; no es un contador en vivo. Las investigaciones históricas finalizadas pueden tener `progress: null`.

`progress` contiene:

- `phase`: `preparing`, `planning`, `reviewing`, `searching`, `synthesizing`, `saving`, `completed`, `failed`, `cancelled` o `interrupted`.
- `totalBatches`, `completedBatches`, `totalPassages`, `reviewedPassages`: trabajo documental planificado y terminado. Si un bloque se divide por tamaño de contexto, se cuenta terminado después de revisar todas sus subdivisiones. Un fallo parcial no cuenta el bloque completo.
- `activeCalls`, `queuedCalls`, `completedCalls`: intentos HTTP del modelo en curso, en cola y terminados con respuesta satisfactoria. No representan progreso interno del razonamiento del modelo. Las llamadas de búsqueda web se identifican por su fase.
- `waitingReason`: `quota`, `capacity` o `null`; `retryAt` indica el próximo instante conocido de admisión por cuota. Puede haber simultáneamente llamadas activas y otras esperando. Un reintento puede volver a esperar según las cabeceras siguientes del proveedor.
- `startedAt`, `deadlineAt`, `lastHeartbeatAt`, `lastProgressAt`: fechas UTC. El heartbeat se persiste cada cinco segundos y al cambiar el seguimiento. Solo las fases y el trabajo terminado actualizan `lastProgressAt`.

`health.liveness` distingue `alive`, `stale`, `expired`, `finished` y `unknown`. `health.activity` distingue `working`, `waiting_quota`, `queued`, `advancing`, `no_recent_progress`, `finished` y `unknown`. `working` confirma una llamada HTTP activa; no demuestra que el proveedor esté progresando internamente. Comparar `lastProgressAt` con `serverTime` permite saber cuánto lleva sin terminar trabajo. Una espera de cuota mantiene vivo el heartbeat sin aumentar los bloques completados.

## Detección de interrupciones

Al arrancar y cada cinco segundos, el servidor reconcilia las investigaciones pendientes:

- Plazo vencido: `status: failed`, error `RESEARCH_TIMEOUT`.
- Heartbeat sin renovar durante 30 segundos: `status: failed`, error `RESEARCH_INTERRUPTED`.
- Investigación antigua sin seguimiento: se considera interrumpida después de cinco minutos, el máximo permitido por la configuración actual.

La reconciliación bloquea y vuelve a comprobar las filas antes de cerrarlas. Conserva las investigaciones con heartbeat reciente de otras instancias. Un resultado o heartbeat tardío no puede sobrescribir un estado terminal ni guardar una respuesta después de la interrupción. Los contadores alcanzados se conservan; no se reintentan automáticamente trabajos ni se generan nuevas llamadas de pago.

Si la API está caída no puede emitir heartbeats ni responder al sondeo: el consumidor debe tratar el fallo de conexión como falta de seguimiento. Una pausa del proceso o de la persistencia superior a 30 segundos invalida su lease, aunque el proceso se recupere posteriormente.

## Validación

```sh
npm run check --prefix server
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test npm test --prefix server
```

Las pruebas usan proveedores simulados y esquemas PostgreSQL locales aislados. Cubren progreso antes de terminar el POST, heartbeat sin avance ficticio, esperas por cuota, aislamiento entre investigaciones, cancelación, timeout, recuperación tras reinicio, exclusión de resultados tardíos y sondeo sin consumir la cuota de creación.
