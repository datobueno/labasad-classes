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
