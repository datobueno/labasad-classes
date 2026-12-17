# LABASAD classes

Prototipo en React, TypeScript y Vite de la vista **Fuente / Lector PDF y subrayados**. [Referencia de Figma](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa/6_formalizacion_flujos_y_skills?node-id=166-12493).

El lector muestra un documento de ejemplo con texto seleccionable. Desde la barra superior puedes abrir el PDF, ocultar los paneles y añadir el pasaje seleccionado al listado. El listado y las tarjetas reutilizan los componentes originales de Figma Make desde `src/make/`. Los subrayados añadidos, los favoritos y los vínculos a preguntas duran hasta que se recarga la página.

## Desarrollo

```sh
npm ci
npm run dev
npm run build
```

## GitHub Pages

El build genera un sitio estático en `dist/`. El workflow **Deploy to GitHub Pages** se ejecuta manualmente cuando el repositorio tiene GitHub Actions configurado como fuente de Pages.

## Frontend con backend persistente

El frontend usa los contratos de `feature/persistent-backend` sin cambiar la API.
Para conectarlo a un backend local ya arrancado:

```sh
VITE_USE_BACKEND=true VITE_API_BASE_URL=http://127.0.0.1:8787 npm run dev -- --host localhost --port 5174 --strictPort
```

El backend debe permitir `FRONTEND_ORIGIN=http://localhost:5174`. Sin
`VITE_USE_BACKEND=true`, se conserva el modo demostración para el build estático.
Estas variables se pasan al proceso; no hace falta crear archivos de entorno.

En modo conectado, las carpetas, documentos PDF/TXT/MD, subrayados, favoritos,
notas, preguntas y conversaciones se guardan mediante la API. La importación de
carpetas conserva su jerarquía y comunica los errores por archivo. El último
documento abierto se recupera al recargar. Los borradores del campo flotante
se conservan por documento durante la sesión. La investigación respeta el modo
mock/live y los permisos de envío externo del backend.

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
npm --prefix server run dev
# En otra terminal:
npm run dev -- --host localhost --port 5173 --strictPort
```

El backend se limita a 127.0.0.1:8787. El frontend debe abrirse en http://localhost:5173. Ajustar FRONTEND_ORIGIN si se cambia el origen local. Las migraciones SQL se aplican al arrancar. La base SQLite y archivos se guardan en data/ (fuera de Git); realizar copias con el servidor detenido. El build estático sin VITE_USE_BACKEND=true conserva los datos de demostración. No se debe compilar el despliegue de Pages con la configuración del backend local.

### Investigación

El modo mock es el predeterminado: no realiza llamadas externas ni inventa fuentes. Para habilitar llamadas reales, configurar RESEARCH_MODE=live, GROQ_API_KEY y FIRECRAWL_API_KEY únicamente en server/.env. Cada investigación requiere consentimiento de envío a GroqCloud y permiso separado para buscar en Firecrawl. El modelo recibe pregunta, un fragmento de hasta 32.000 caracteres del documento, selección, subrayados e historial reciente; no recibe el archivo binario. Firecrawl recibe consultas generadas y URLs públicas seleccionadas. No introducir documentos confidenciales. El filtro heurístico de consultas no garantiza anonimización.

Límites: 3 consultas, 10 resultados por consulta, 5 extracciones, timeout y registro de tokens/llamadas. El código no activa servicios de pago. Verificar los límites de las cuentas externas por separado.

### API

Todas las mutaciones requieren X-Local-Client: labasad. El header es protección local adicional, no autenticación. Entradas JSON excepto POST /api/documents (multipart, campo file, opcionales title/authors/folderId). Respuestas JSON, 201 creación, 204 eliminación o vínculo, 400 validación, 403 origen/consentimiento, 404 recurso, 409 conflicto, 413 tamaño, 422 extracción, 429 cuota/límite, 502/504 proveedor. Errores: {error:{code,message}}.

- GET /api/health
- GET, POST /api/folders; PATCH, DELETE /api/folders/:id. Campos name,parentId; solo se eliminan carpetas vacías.
- GET, POST /api/documents; GET, PATCH, DELETE /api/documents/:id; GET /api/documents/:id/file y /content. PATCH title,authors,folderId. File soporta Range.
- GET, POST /api/documents/:id/highlights; PATCH, DELETE /api/highlights/:id. POST selectedText,startOffset,endOffset,page opcional,color,note,isFavorite; PATCH admite también questionIds. Offsets UTF-16 sobre texto canónico devuelto en /content.
- GET, POST /api/documents/:id/questions; PATCH, DELETE /api/questions/:id. Campo content.
- PUT, DELETE /api/highlights/:id/questions/:questionId.
- GET, POST /api/documents/:id/conversations; GET /api/conversations/:id/messages.
- POST /api/research: question,documentId,conversationId opcional,selectedText,highlightIds,allowExternal,allowWeb. Devuelve status,mode,conversationId,answer,queries,sources,usage.

Al borrar un documento se eliminan sus anotaciones, preguntas, conversaciones y fuentes por cascada. El archivo se mueve temporalmente antes del borrado. Al arrancar se restauran archivos .deleting asociados a filas existentes y se trasladan los archivos huérfanos reconocidos a data/recovery, sin eliminarlos. Los originales ausentes se notifican en el log; recuperar desde copia de seguridad. Los PDFs escaneados sin texto conservan el original; no hay OCR. El lector usa texto extraído por página y enlace al PDF original, no reconstruye el layout gráfico.

### Verificación

```sh
npm --prefix server run check
npm --prefix server test
npm run build
```

Las pruebas usan SQLite temporal y proveedor mock. Incluye recuperación del último documento abierto, renombrado y movimiento, edición de anotaciones y selección entre páginas. El componente de investigación adapta la geometría y reglas del scaffold Figma 219:3949 a la pregunta obligatoria. Pendiente cotejo visual pixel-perfect en navegador y llamadas reales con credenciales propias. No se modifica el workflow de Pages.

### Contratos externos revisados

- https://console.groq.com/docs/model/openai/gpt-oss-20b
- https://console.groq.com/docs/structured-outputs
- https://docs.firecrawl.dev/features/search
- https://docs.firecrawl.dev/features/scrape

La privacidad de las consultas generadas no se puede garantizar mediante filtros heurísticos. No usar con información confidencial ni exponer el puerto fuera de loopback. Las llamadas reales requieren claves y consentimiento explícito.

## Estado inicial del walkthrough

La biblioteca de bienvenida y sus seis subrayados proceden de `src/walkthrough.json`.
Incluye Investigación, Proyectos, Referencias, Archivo y Recursos, con lecturas
y ejemplos de favoritos, notas y preguntas vinculadas. Los pasajes se corresponden
con el texto del documento de ejemplo. En la rama del backend, el arranque añade
estos datos una sola vez y conserva los documentos existentes. Un marcador en
`data/walkthrough-v1.json` evita recrearlos después de editarlos o eliminarlos.
Sin un último documento abierto, se muestra Material de lectura.
