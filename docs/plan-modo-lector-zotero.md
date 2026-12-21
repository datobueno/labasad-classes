# Integración del modo lector de Zotero

Fecha: 21 de diciembre de 2026. Estado: plan; implementación pendiente.

## Objetivo y experiencia

Ofrecer el modo lector nativo de Zotero para PDFs dentro del shell GoodPoint: texto continuo a una columna, ajustes de lectura y los mismos subrayados, preguntas y conversación del PDF original.

El menú de fuente ofrecerá «PDF original», «Modo lector» y «Texto extraído». La última opción conserva el lector HTML como recuperación y sigue siendo el lector de TXT/MD/demo. Cambiar entre PDF y modo lector no desmontará el motor. La selección temporal se limpiará al cambiar; los borradores del composer se conservarán. Se mantendrá la posición mediante el mapeo de Zotero, con recuperación a página cuando no exista correspondencia exacta.

Estados específicos: preparando lectura, progreso cuando esté disponible, listo y no disponible con reintento. Un fallo de SDT no debe impedir abrir el PDF. La preparación se iniciará al solicitar el modo lector; cualquier preparación anticipada del motor deberá controlarse. Tamaño de texto, tipografía e interlineado se expondrán mediante las capacidades de apariencia de upstream.

## Hallazgos de la inspección

- La revisión fijada en `scripts/build-zotero.mjs`, `0b70029124530423683dfd1b56ffc3b867d53b17`, ya incluye la vista SDT y el cambio de modo. No se justifica actualizar el reader antes de probarla.
- El reader acepta `getSDTPack`. El cliente de desarrollo upstream usa un `document-worker` servido desde un proyecto hermano; ese ejemplo no constituye una distribución web de producción preparada para GoodPoint.
- La vista SDT convierte anotaciones a posiciones del documento original cuando puede. Hay que comprobar los casos sin conversión antes de permitir persistencia.
- El parche actual expone selección, limpieza y localización sobre `_primaryView`, que sigue siendo el PDF. Además, el callback de selección invoca `view.hostSelection()`, método que actualmente añadimos solo a PDF. Activar SDT sin adaptar estos puntos rompe el flujo del composer.
- El wrapper calcula el rectángulo de selección buscando el primer iframe de la vista primaria. Con SDT hay una vista superpuesta: debe usarse el iframe activo.
- Los contratos actuales guardan geometría PDF y offsets canónicos. La propuesta conserva ambos.

## Secuencia de implementación

### 1. Prueba de viabilidad y empaquetado

Identificar y fijar una revisión compatible del generador `document-worker`, sus dependencias, recursos y versiones SDT. Preparar una construcción reproducible, con fuentes y licencias, utilizando scripts propios y el flujo de parche existente. Verificar carga del worker, fuentes, CMaps y WASM bajo la ruta del motor y con base relativa.

Crear un adaptador propio que entregue los bytes del PDF al worker y devuelva el paquete requerido por `getSDTPack`. Conservar una copia o una fuente recuperable de los bytes: transferir el buffer al worker no debe invalidar el PDF abierto. Usar el digest real del original; el hash ficticio del ejemplo upstream no sirve para producción.

Primera aceptación: un PDF a dos columnas puede abrirse en SDT, volver al PDF y conservar una ubicación coherente. Registrar tiempo de preparación, memoria y recursos necesarios. Resolver esta prueba antes de ampliar UI o persistencia.

### 2. Adaptador de vista activa y selección

Exponer operaciones propias y acotadas para activar/desactivar lectura, observar estado y ajustar apariencia. Mantener el acceso a APIs internas upstream dentro del parche/wrapper; React seguirá usando mensajes tipados.

Separar operaciones de la vista activa —selección, limpieza, foco, búsqueda, localización y rectángulos— de las operaciones geométricas que requieren el PDF base. Convertir selecciones SDT a posiciones PDF mediante el mapeo nativo y después al texto canónico mediante `canonicalSelection`.

Aceptar un guardado únicamente cuando la correspondencia sea inequívoca y el texto coincida exactamente con los offsets guardados. No buscar solo la primera coincidencia textual. Si la conversión falla, conservar el borrador y ofrecer PDF/texto extraído. Comprobar también selecciones parciales, bloques y límites multipágina admitidos por el contrato actual.

### 3. Subrayados y navegación compartidos

Reutilizar `annotationId`, UUID del highlight, geometría PDF y endpoints existentes. Crear en SDT, editar color/nota, eliminar, recargar y alternar vistas debe operar sobre el mismo registro, sin duplicados. Los subrayados recuperados de documentos antiguos conservarán identidad, favoritos y preguntas enlazadas.

Adaptar navegación desde tarjetas, fuentes de Ask y entidades a la vista activa. La marca temporal de una entidad seguirá sin crear una anotación. Si una posición no es representable en SDT, comunicarlo y ofrecer abrirla en PDF o texto extraído. No prometer que las zonas omitidas por el modo lector estarán visibles.

### 4. UI, estado y ciclo de vida

Conectar el menú de fuente y controles de apariencia con el host. Persistir preferencia de modo y apariencia por documento/digest, separada del estado PDF cuando sea necesario. Restaurar el modo solo después de disponer de SDT válido.

Primera versión: generación local en worker y reutilización en memoria durante la sesión del documento, sin tablas ni endpoints nuevos. Cancelar o descartar trabajo al cambiar de documento; terminar workers y liberar buffers/URLs al desmontar. Deduplicar solicitudes y serializar cambios rápidos de modo. Un resultado de una generación anterior nunca modificará el documento activo.

### 5. Verificación y documentación

Ampliar verificaciones del puente y mapeo, y la prueba de navegador con fixtures aislados. Casos de aceptación:

- PDF a dos columnas: selección SDT → composer/Ask → guardado → PDF → recarga; mismo texto, UUID y ancla.
- Subrayado creado en PDF visible y editable en SDT; borrado sincronizado desde ambas vistas.
- Ligaduras, guiones, Unicode, texto repetido, selección multipágina y posiciones sin mapeo: resultado exacto o rechazo explícito.
- Navegación desde highlights, fuentes y entidades; búsqueda y selección tras cambiar tamaño de letra.
- Cambio rápido de modo/documento, preparación fallida, reintento, worker ausente y PDF sin texto.
- Scroll, foco, Escape y composer dentro del viewport a 1512, 900, 760 y 390 px.
- Apertura desde artefacto construido y base relativa, sin recursos perdidos ni llamadas a proveedores externos.

Ejecutar `node scripts/verify-reader.mjs`, `npm run verify:zotero` y `npm run verify:zotero:browser` con sus prerrequisitos. Ejecutar `npm run build` con assets preparados y las comprobaciones TypeScript pertinentes; el build Vite no sustituye al typecheck. Si se modifica backend, añadir su check y pruebas específicas con base dedicada. Actualizar `docs/zotero-reader.md` y README para reflejar el soporte real.

## Archivos previstos

| Área | Archivos |
| --- | --- |
| Construcción y adaptación upstream | `scripts/build-zotero.mjs`, `scripts/patch-zotero.mjs`; adaptador propio del worker por añadir |
| Puente y ciclo de vida | `src/zotero-reader-bridge.ts`, `src/zotero-frame.ts`, `src/ZoteroReaderHost.tsx` |
| Selección canónica | `src/zotero-annotations.ts` |
| Controles y presentación | `src/main.tsx`, `src/reader.css` |
| Verificación | `scripts/verify-zotero.mjs`, `scripts/verify-zotero-browser.mjs` y fixtures asociados |
| Documentación | `docs/zotero-reader.md`, `README.md` |

Hay cambios locales previos en varios de estos archivos: la implementación debe incorporarlos sin reemplazarlos.

## Decisiones pendientes y límites

El punto de mayor incertidumbre es la construcción del generador SDT compatible para navegador; el segundo es la precisión del mapeo de selección con los documentos reales. La fase 1 determina los recursos y dependencias concretos antes de estimar el resto.

Instalar nuevas dependencias o editar configuración requiere aprobación según AGENTS.md. Si la prueba exige ampliar el contrato de anotaciones, detener esa parte y presentar el cambio concreto antes de implementarlo. El plan base no necesita migraciones ni cambios de API. OCR, EPUB, TTS, sincronización Zotero y caché SDT persistente quedan fuera de esta integración inicial.

Validación realizada para este plan: inspección estática del código propio y de las fuentes upstream presentes. No se han ejecutado builds ni pruebas funcionales del modo lector.
