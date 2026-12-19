# Inserción de archivos en la biblioteca

Referencia: [Figma, Drag insert](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa?node-id=278-4422).

Al arrastrar archivos locales sobre la mitad superior o inferior de un documento, la línea de 1 px indica el hueco anterior o posterior y conserva la sangría de su carpeta. Soltar sobre una carpeta mantiene la importación al final, sin desplegarla. Cancelar o salir de la barra retira el indicador. La búsqueda filtrada no admite inserción por posición.

`POST /api/documents` conserva los campos multipart existentes y acepta un campo opcional `beforeId` **o** `afterId`, UUID de un documento de la carpeta de destino. Un ancla que no pertenece a esa carpeta devuelve 400. Sin ancla, importa al final. Cada importación guarda `position`, reajusta los hermanos dentro de una transacción y serializa las importaciones concurrentes de esa carpeta. `GET /api/documents` devuelve los registros ordenados por `position`, fecha e ID; los metadatos de documento incluyen `position`.

Los archivos de una selección se importan en secuencia: cada éxito pasa a ser el ancla del siguiente. Los errores se muestran sin eliminar los archivos ya importados ni alterar los originales locales.

Aplicar `server/db/postgres-migrations/0003_document_order.sql` con el comando de migración existente antes de reiniciar el backend. Desde `server/`, con `DATABASE_URL` ya configurada en el proceso:

```sh
npx tsx scripts/migrate-supabase.ts schema
```

La migración añade la posición y conserva un orden determinista por fecha e ID para documentos existentes. No modifica SQLite histórico ni los archivos originales. Las carpetas conservan su orden actual y preceden a los documentos en el árbol.
