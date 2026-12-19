# Migración de GoodPointV2 a Supabase

## Plan y alcance

1. Inventariar el backend real: Express, Drizzle y SQLite; mantener React y los contratos HTTP.
2. Crear un esquema PostgreSQL equivalente con claves, índices, restricciones, JSONB y booleanos. Habilitar RLS y revocar permisos de los roles del navegador.
3. Adaptar consultas y transacciones del backend a async/await mediante postgres.js y Drizzle.
4. Importar una instantánea consistente de SQLite en una transacción PostgreSQL. Rechazar destinos ocupados y fuentes con relaciones o archivos rotos. Comprobar recuentos antes del commit.
5. Probar importación, rollback, persistencia, anotaciones, conversaciones y fuentes contra PostgreSQL local.
6. Crear el proyecto Supabase, configurar la conexión del servidor, importar y verificar antes del cambio de uso.

Completados los pasos 1–6 el 19 de diciembre de 2026 en el proyecto `wrzntmzpqxcxgxdzcsta`. Importados y verificados: 10 carpetas, 16 documentos, 8 subrayados, 2 preguntas, 2 vínculos, 16 conversaciones, 40 mensajes, 26 investigaciones y 5 fuentes. Copia de seguridad local previa en `data/backups/supabase-2026-12-19/`. El backend actualizado requiere DATABASE_URL; no cambia automáticamente a SQLite si falla la conexión.

## Crear y conectar Supabase

Crear un proyecto llamado GoodPointV2 desde https://supabase.com/dashboard, preferiblemente en una región europea si los datos se usan en España. Elegir la organización y el plan expresamente; no contratar recursos de pago sin autorización.

En **Connect**, copiar la URI del **Session pooler**, puerto **5432**. La conexión directa también sirve si el equipo tiene conectividad IPv6. No usar el Transaction pooler (6543) con este backend persistente.

Configurar `DATABASE_URL` solamente en el entorno del servidor. No compartirla por chat, añadirla a Git ni usar una variable VITE_. Este cambio no lee ni edita archivos .env. Las conexiones remotas exigen TLS. [Conexión con postgres.js](https://supabase.com/docs/guides/database/postgres-js).

El proyecto conserva el backend local y sus controles de localhost. No habilita acceso público, cuentas multiusuario ni despliegue. Los archivos originales siguen en `DATA_DIR/uploads`; Supabase almacena los registros y texto extraído. No borrar ni cambiar DATA_DIR al cambiar la base de datos.

## Preparar el esquema e importar

Detener el backend antes de importar para evitar cambios en SQLite o los archivos durante el corte. Guardar una copia coherente de SQLite mediante su API de backup, junto a uploads y walkthrough-v1.json; si se copia manualmente una base activa, también depende de su WAL.

Desde la raíz, con DATABASE_URL ya configurada en el entorno:

```sh
cd server
npx tsx scripts/migrate-supabase.ts schema
npx tsx scripts/migrate-supabase.ts import /ruta/absoluta/GoodPointv2/data/database.sqlite
npm start
```

La importación conserva IDs, fechas, selecciones, favoritos, preguntas, conversaciones y fuentes. Incluye los metadatos de tarjetas y acepta versiones antiguas de SQLite sin esos campos. No modifica la base original ni copia los PDF. Los recuentos se imprimen únicamente después del commit. Un destino con datos se rechaza; no se fusiona ni sobrescribe. Si falla una fila, se revierte toda la importación. La creación del esquema es independiente, transaccional y repetible.

El marcador de los ejemplos se lleva al destino si existe en el directorio original, para no resucitar ejemplos borrados. Las investigaciones pendientes mantienen su estado original; detener el backend cuando no haya investigaciones activas.

Comprobar /api/health, biblioteca, apertura de originales, favoritos, preguntas y una conversación después de importar. Reiniciar y comprobar persistencia. No reanudar escrituras en SQLite después del corte. Para volver atrás antes de aceptar escrituras nuevas, usar la versión anterior del backend con la copia SQLite y sus archivos. Volver atrás después de nuevas escrituras exige reconciliar esos datos; esta herramienta no hace migración inversa.

## Validación reproducible

Instalar las dependencias autorizadas mediante npm install en server. Para integración, usar una base PostgreSQL local dedicada; las pruebas crean y eliminan esquemas aislados. Rechazan destinos remotos.

```sh
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test npm test --prefix server
npm run check --prefix server
npm run build
```

Contenedor usado en esta sesión: `goodpoint-supabase-test`, PostgreSQL 17, puerto 55439 limitado a 127.0.0.1. Usa autenticación trust exclusivamente para pruebas locales, nunca para producción. Puede arrancarse/pararse con Docker sin afectar otros contenedores.

SQLite se conserva únicamente para la importación y la prueba de sus migraciones históricas, mediante server/db/sqlite.ts y sqlite-schema.ts. El servidor de producción usa server/db/index.ts y schema.ts (PostgreSQL).

## Nombre de las fuentes web

La entidad actual es `websource` (`research_id` → `research.id`). Las respuestas API exponen la colección como `websources` y el frontend utiliza el tipo `WebSourceRecord`. La migración PostgreSQL `0002_rename_sources_to_websource.sql` renombra la tabla, sus restricciones e índice sin copiar ni borrar datos. El importador sigue leyendo `sources` desde SQLite histórico y lo inserta en `websource`. Los registros de migraciones ya aplicadas conservan su SQL original.

Renombrado aplicado en Supabase el 19 de diciembre de 2026. Verificadas las 5 fuentes existentes, la igualdad de sus filas antes y después, sus vínculos con investigaciones y la conservación de RLS y permisos.
