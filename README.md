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

## Estado inicial del walkthrough

La biblioteca de bienvenida y sus seis subrayados proceden de `src/walkthrough.json`.
Incluye Investigación, Proyectos, Referencias, Archivo y Recursos, con lecturas
y ejemplos de favoritos, notas y preguntas vinculadas. Los pasajes se corresponden
con el texto del documento de ejemplo. En la rama del backend, el arranque añade
estos datos una sola vez y conserva los documentos existentes. Un marcador en
`data/walkthrough-v1.json` evita recrearlos después de editarlos o eliminarlos.
Sin un último documento abierto, se muestra Material de lectura.
