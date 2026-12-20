# Propuesta de integración Zotero Reader

Estado: aprobada por el usuario el 19 de diciembre de 2026. Implementación y comandos en `docs/zotero-reader.md`. Este documento conserva la propuesta aprobada como referencia de alcance.

Referencia: [Viewer 271:4110](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa/6_formalizacion_flujos_y_skills?node-id=271-4110). Amplía `docs/zotero-reader-assessment.md` y las anotaciones ZR-01 a ZR-12, verificadas en Figma el 19 de diciembre de 2026.

## Alcance que se propone aprobar

Integrar el PDF original con el motor Zotero dentro del shell GoodPoint. Mantener biblioteca, subrayados, conversación, preguntas y exportación. Conservar el lector HTML para TXT/MD/demo y recuperación. La segunda referencia refluida, EPUB, OCR, TTS y sincronización con bibliotecas Zotero quedan fuera de esta entrega.

El checkout usa React/Vite/CSS y Express/Drizzle. PostgreSQL es el backend activo; SQLite se conserva para compatibilidad y las pruebas que lo utilicen. No introducir FastAPI ni Tailwind.

## Distribución y configuración

- Fijar `zotero/reader` al commit `0b70029124530423683dfd1b56ffc3b867d53b17` y sus submódulos. Instalar sus dependencias en un checkout de construcción aislado dentro del repositorio, ignorado por Git; no instalar un supuesto paquete React `zotero-reader`.
- Añadir un script propio de construcción reproducible, manifiesto de revisión y comprobación de assets. Consumir exclusivamente la distribución `web`, con workers, CMaps, fuentes y locales. Servirla en una ruta del mismo origen compatible con `base=./`, tanto en desarrollo como en build.
- Añadir los scripts necesarios a `package.json` y las exclusiones correspondientes a `.gitignore`. Si Vite requiere configuración para servir los artefactos, añadir configuración limitada a esa ruta. Las versiones exactas y cualquier ajuste del lockfile se documentarán tras ejecutar el build.
- No editar bundles, `node_modules/`, `dist/`, `generated/` ni `temp_pdfs/`. Si el puente de selección requiere adaptar upstream, mantener un parche propio separado y aplicarlo únicamente al checkout de construcción; registrar el delta y su prueba.
- Conservar licencia, avisos y fuentes correspondientes a cualquier artefacto distribuido. La revisión de compatibilidad AGPL indicada en el assessment sigue pendiente; la aprobación técnica de este documento no equivale a una conclusión jurídica ni autoriza distribución pública.

## Archivos propios previstos

| Archivo o área | Cambio |
| --- | --- |
| `src/ZoteroReaderHost.tsx` | Iframe por documento/generación; carga abortable de bytes; estados de carga y error; recuperación HTML. |
| `src/zotero-reader-bridge.ts` | Mensajes tipados con versión, documento, generación y petición; validación de origen, ventana y payload. |
| `src/zotero-annotations.ts` | Mapeo por página entre selección PDF y offsets canónicos; conversión de identidad y geometría. |
| Wrapper web propio y parche upstream, si resulta necesario | Crear el reader, esperar inicialización, exponer selección y navegación mediante el puente. No consultar `_state` desde React. |
| `src/main.tsx`, `src/reader.css` | Montaje para PDFs remotos; toolbar única; selección y composer; navegación entre PDF y tarjetas. |
| `src/api.ts` | Tipos y llamadas a los nuevos endpoints de anclas. |
| `server/db/schema.ts`, migración PostgreSQL nueva | Persistencia de geometría e identidad, sin reextraer documentos ni alterar offsets existentes. |
| Esquema/migración SQLite y pruebas asociadas | Equivalencia para entornos de prueba compatibles; no migrar el archivo SQLite histórico. |
| Rutas y servicio propios del reader | Escritura atómica de highlight y ancla; lectura y reconciliación; idempotencia. |
| `scripts/` y pruebas del servidor | Verificación del puente, mapeo, persistencia, compatibilidad y flujo de navegador. |

## Contrato nuevo propuesto

Conservar los cuerpos y respuestas actuales de highlights, documentos y preguntas. No añadir geometría a las respuestas vigentes ni enviar campos nuevos a sus validadores estrictos.

Crear una tabla `reader_annotations` con:

- `highlight_id`: clave primaria y referencia a `highlights.id`, borrado en cascada.
- `document_id`: documento propietario, validado contra el highlight.
- `annotation_id`: identidad estable del motor; única por documento.
- `version`: versión del ancla, inicialmente `1`.
- `file_digest`: SHA-256 de los bytes originales, calculado o verificado por el servidor, para detectar cambios del archivo.
- `position`: JSON validado de geometría PDF; índices de página desde cero y coordenadas PDF finitas. Para selección multipágina, guardar segmentos explícitos por página, traducidos al formato soportado por upstream.
- `created_at`, `updated_at`.

Endpoints adicionales bajo `/api`:

| Método y ruta | Comportamiento |
| --- | --- |
| `GET /documents/:id/reader-annotations` | Devuelve anclas del documento e identidad del archivo. Los highlights existentes se siguen obteniendo por su endpoint actual. |
| `PUT /documents/:id/reader-annotations/:annotationId` | Crea o actualiza highlight y ancla en una transacción. Acepta selección canónica, atributos compatibles y geometría versionada. Puede enlazar un `highlightId` existente del mismo documento para recuperar una anotación antigua. Devuelve `{ highlight, readerAnnotation }`. |
| `DELETE /documents/:id/reader-annotations/:annotationId` | Borra highlight y ancla de manera atómica; la repetición de la misma eliminación devuelve éxito sin recrear nada. |

El `PUT` reutiliza la identidad estable y una restricción única para evitar duplicados, incluidas peticiones concurrentes. Si la identidad ya está asociada a otro highlight, rechazar la reasignación. Validar siempre `extractedText.slice(startOffset, endOffset) === selectedText`. No aceptar un digest cliente como prueba de identidad. Definir límites de páginas, rectángulos y tamaño del payload en los validadores y pruebas antes de habilitar escritura.

El PATCH actual de color, nota o favorito sigue actualizando el highlight; el adaptador reconcilia el motor sin bucles. Un reposicionamiento por el PATCH existente debe invalidar el ancla geométrica asociada en la misma transacción, para evitar restaurar una posición antigua. Esto conserva la forma del contrato, pero requiere actualizar su implementación y pruebas. El DELETE actual elimina el ancla mediante la clave externa.

## Comportamiento y aceptación

1. PDF real a dos columnas → selección → composer existente → pregunta/subrayado → confirmación de servidor → recarga → misma posición → navegación en ambos sentidos.
2. Comprobar si el guardado de pregunta y highlight existente requiere coordinación adicional; no declarar éxito parcial como guardado completo ni reintentar POST sin reconciliar.
3. Mantener el texto canónico. Buscar por página con un mapa de vuelta a índices originales que soporte Unicode, ligaduras, guiones y espacios. Ante repeticiones ambiguas, impedir el guardado y conservar el borrador con error visible.
4. Recuperar highlights antiguos únicamente si se demuestra correspondencia inequívoca; conservar los demás y ofrecer recuperación HTML. Escaneados visibles sin prometer selección textual u OCR.
5. Abortos y mensajes de generaciones anteriores no cambian la fuente actual. Escape devuelve foco. El composer sigue la selección al hacer scroll, zoom, rotar o abrir paneles, sin salir del viewport.
6. Referencia visual: toolbar 52 px, sidebar compacta 48 px, separación 16 px y composer inicial 453×52 px limitado al ancho disponible. Mantener controles accesibles de página, zoom y búsqueda, sin duplicar toolbars.
7. Validar 1512×982 y anchos 900/760/390, errores de red, PDF corrupto/protegido, selección multipágina, restauración y borrados desde ambos paneles.

Comandos de validación previstos: `npm run build`, `node scripts/verify-reader.mjs`, `node scripts/verify-highlight-export.mjs`, `npm --prefix server run check` y `npm --prefix server test`, además de pruebas nuevas del viewer. El build actual no certifica una integración que todavía no existe.

La aprobación solicitada cubre implementar y probar estos cambios localmente, instalar dependencias del build aislado, editar la configuración indicada, añadir contratos y preparar migraciones. No incluye ejecutar migraciones sobre una base de datos compartida ni desplegar a producción. Si el spike demuestra que upstream no permite el flujo necesario, documentar el bloqueo antes de sustituir el motor o ampliar el alcance.
