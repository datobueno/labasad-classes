# Cómo procesaría GoodPoint las entidades de un PDF

Plan posterior acordado: [priorización de entidades y presentación en dos grupos](plan-priorizacion-entidades.md).
Describe trabajo pendiente; no modifica el estado de implementación documentado aquí.

**Diseño del 20 de diciembre de 2026 · Implementación inicial del 21 de diciembre.**

**Actualización · 21 de diciembre de 2026:** se mantiene el alcance básico de
spaCy (personas, organizaciones y lugares). Se concreta la interacción de clic,
resaltado temporal y navegación entre apariciones. La implementación inicial ya
incluye cola, proceso Python local, lectura paginada y panel del lector. La
activación en la base de datos de la aplicación se ha completado tras autorización
expresa del usuario, con migración y reinicio de la API verificados.

Al subir un PDF, GoodPoint guardaría el documento y pondría en marcha la
detección de entidades automáticamente. **No haría falta abrirlo, entrar en una
sección ni pulsar un botón.** El usuario podría seguir trabajando mientras se
analiza en segundo plano. Al abrirlo después, encontraría el resultado guardado
o su estado de procesamiento.

Este documento sigue el formato del [diagrama de extractos](como-se-seleccionan-los-extractos.md).
El recorrido siguiente describe el diseño de referencia. El estado ejecutado,
los contratos concretos y las condiciones de activación se recogen al final.

## Recorrido propuesto

```mermaid
sequenceDiagram
  autonumber
  actor U as Usuario
  participant UI as Biblioteca / Documento
  participant GP as API GoodPoint
  participant DB as PostgreSQL
  participant W as Procesador en segundo plano
  participant S as spaCy local (Python)

  U->>UI: Sube uno o varios PDF
  loop Por cada PDF aceptado
    UI->>GP: Envía el archivo
    GP->>GP: Extrae texto y páginas con el parser actual
    GP->>GP: Guarda el archivo original
    GP->>DB: Guarda documento y trabajo de entidades en una transacción
    Note over GP,DB: Con texto: pendiente · Sin texto: omitido
    DB-->>GP: Guardado confirmado
    GP-->>UI: PDF importado (respuesta actual)
    Note over U,UI: Puede seguir trabajando o cerrar la pestaña
  end

  loop Mientras el servidor está activo
    W->>DB: Reclama un trabajo pendiente con bloqueo temporal
    DB-->>W: Texto guardado, páginas y versión del análisis
    W->>W: Selecciona idioma y modelo compatibles
    alt Idioma compatible y texto disponible
      W->>DB: Marca procesando
      W->>W: Divide el texto en bloques conservando posiciones
      loop Por cada bloque
        W->>S: Envía texto sin modificar e idioma
        S-->>W: Menciones, etiquetas y posiciones locales
        W->>W: Convierte posiciones y valida contra el texto guardado
        W->>DB: Guarda bloque validado y progreso
      end
      W->>DB: Publica resultado completo y marca completado en una transacción
      Note over W,DB: Cero menciones también puede ser un resultado completo
    else Sin texto o idioma no compatible
      W->>DB: Marca omitido con motivo
    end
  end

  opt Fallo temporal o reinicio durante el análisis
    W->>DB: Conserva progreso y programa un reintento automático limitado
    Note over W,DB: Al reiniciar, recupera trabajos cuyo bloqueo haya caducado
  end
  opt Fallo permanente o reintentos agotados
    W->>DB: Marca error sin afectar al PDF importado
  end

  opt La biblioteca o el documento están visibles
    UI->>GP: Consulta estado y resultados guardados
    GP->>DB: Lee el análisis del documento
    DB-->>GP: Estado, progreso y resultado disponible
    GP-->>UI: En cola / Procesando / Entidades / Motivo de omisión o error
    Note over UI,GP: Consultar o abrir nunca inicia el procesamiento
  end
```

## Qué vería el usuario

| Momento | Comportamiento previsto |
| --- | --- |
| Termina la importación | El PDF ya está disponible. Se muestra «Entidades en cola» o «Procesando entidades». |
| Se suben varios PDF | Todos quedan en cola automáticamente, incluso los que no se abran. |
| Se abre otro documento o se cierra la pestaña | El trabajo continúa mientras el servidor esté activo. Si se apaga, se recupera al arrancar de nuevo. |
| Termina el análisis | La biblioteca deja de mostrar el estado de espera. En el documento aparece la lista agrupada de entidades, con tipo, número de apariciones y páginas. |
| Se pulsa una entidad | Se selecciona la entidad, se abre su primera aparición en orden documental y se resalta temporalmente el texto exacto en el lector. Se muestra «1 de N» y navegación anterior/siguiente. |
| Se cambia de aparición | El lector se desplaza a esa aparición y sustituye el resaltado temporal anterior. Si el PDF no permite una correspondencia precisa, se ofrece la página y el contexto sin inventar una posición gráfica. |
| No se detectan entidades | «No se han detectado entidades», únicamente después de revisar todo el texto disponible. |
| El PDF no contiene texto extraíble | «No se pueden detectar entidades: el PDF no tiene texto extraíble». El OCR queda fuera de esta primera versión. |
| Falla el análisis | «No se pudieron procesar las entidades». El PDF sigue disponible; los fallos temporales tienen reintentos automáticos limitados. |

Interfaz prevista: estado discreto en la fila de la biblioteca y pestaña
«Entidades» junto a «Subrayados» y «Conversación» en el panel del documento,
siguiendo la estructura de [Figma, nodo 290:2908](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa/6_formalizacion_flujos_y_skills?node-id=290-2908).
La tabla muestra nombre, tipo y número de menciones; el total cuenta entidades
agrupadas, no apariciones. Los conceptos del ejemplo visual no amplían el alcance
NER acordado. La columna con el icono de conexiones queda fuera del MVP: no se
calculan relaciones entre entidades. No se crean subrayados del usuario automáticamente.

### Clic y resaltado en el documento

- El nombre de cada entidad se puede activar con clic o teclado. Abre siempre
  la primera aparición, ordenada por `startOffset`, `endOffset` e ID como desempate.
  Se mantiene visible la pestaña «Entidades» y se identifica la fila activa.
- «Anterior» y «Siguiente» recorren las apariciones de esa entidad con contador
  «i de N» y página/contexto. En los extremos se desactiva el control correspondiente;
  con una sola aparición se muestra «1 de 1». La navegación abarca todas las
  páginas de resultados de la API, no solo las menciones ya cargadas.
- Se resalta únicamente la aparición activa. El resaltado es temporal en el
  sentido de que no se guarda: permanece hasta cambiar de aparición o entidad,
  cerrar/cambiar de panel o cambiar de documento. No depende de un temporizador.
  El lector desplaza el pasaje a la vista sin modificar anotaciones existentes.
- La localización usa documento, ejecución publicada, ID de mención, texto literal,
  offsets UTF-16 y páginas; no una búsqueda global del nombre que pueda seleccionar
  otra repetición. Una respuesta tardía de otro documento, entidad o ejecución
  se descarta. Cambiar de documento o ejecución invalida la selección anterior.
- En PDF, los offsets deben convertirse en una posición gráfica verificada.
  Si la correspondencia es ambigua, se muestra la página y el contexto con un
  aviso y la opción de localizar el rango exacto en la vista de texto. No se
  presenta como resaltado preciso un simple salto de página.
- La vista de texto resalta el mismo rango canónico. La interacción no guarda
  anotaciones ni incorpora automáticamente la entidad a extractos o conversaciones.

## Qué significa «entidad» en esta primera versión

La propuesta inicial es **reconocimiento de entidades nombradas (NER)**:
personas, organizaciones y lugares. Se conserva siempre la etiqueta original
del modelo y se adapta a una categoría común para mostrarla. Las etiquetas
disponibles dependen del modelo y del idioma; no se presupone que sean iguales.
spaCy devuelve las menciones detectadas en `Doc.ents`, con texto, etiqueta y
posiciones. [Documentación de entidades de spaCy](https://spacy.io/usage/linguistic-features#named-entities).

Por ejemplo, en «María trabaja en OpenAI, en Madrid», el resultado deseado
sería una persona, una organización y un lugar. Es ilustrativo: no es una
predicción comprobada ni una garantía del modelo.

Conceptos como «aprendizaje no supervisado», teorías, metodologías o variables
científicas no quedan cubiertos de forma fiable por ese alcance. Si eso forma
parte de lo que buscas, habrá que añadir reglas o modelos de dominio y evaluarlos.
Tampoco se resolverá automáticamente que una sigla y un nombre completo sean la
misma organización, ni que dos personas con el mismo nombre sean la misma persona.

La implementación inicial usa `es_core_news_sm` y `en_core_web_sm` en CPU,
con spaCy 3.8.7 y modelos 3.8.0. No son una elección final de calidad: sus dominios de entrenamiento
son noticias y textos web, respectivamente, y habría que medir su comportamiento
en PDF académicos. Se fijarían versiones compatibles de spaCy y de los modelos.
[Modelo de español](https://spacy.io/models/es) y [modelo de inglés](https://spacy.io/models/en).

El idioma se infiere del contenido mediante Lingua 2.1.1 en modo local de baja
memoria, con todos sus idiomas. Se exige un valor de detección de al menos 0,7 y
una diferencia de 0,2 respecto al siguiente. La revisión `windows-v2` comprueba
ventanas de 600 caracteres y exige al menos 1.200 caracteres acumulados del mismo
idioma alternativo, con valor de detección ≥0,9 y diferencia ≥0,3. No se rechaza
todo el documento por segmentos cortos de nombres o referencias etiquetados con
otro idioma. Estos umbrales requieren
evaluación con corpus académico. No se usa `lang: "es"` del frontend como evidencia:
actualmente ese valor se asigna al cargar cualquier documento. Si el idioma es
incierto, no compatible o claramente mixto, el análisis se marcará como omitido
con motivo en el MVP, en vez de aplicar silenciosamente el modelo español.

## Cómo encaja con el código actual

La inspección del checkout confirma que la aplicación usa **Express/TypeScript
y PostgreSQL**, y que el PDF se extrae con `pdfjs-dist`. No hay un backend
FastAPI activo que pueda recibir spaCy sin añadir integración Python.

| Punto actual | Cambio propuesto |
| --- | --- |
| [`src/library-upload.ts`](../src/library-upload.ts) envía cada archivo a `POST /api/documents` | Mantener el disparador en el servidor; no depender de `loadSource`, del documento seleccionado ni de un efecto React. |
| [`server/routes/library.ts`](../server/routes/library.ts) guarda archivo y documento | Añadir el trabajo pendiente dentro de la misma transacción del documento. Mantener el cuerpo y el código 201 de la respuesta actual. |
| [`server/services/document-parser.ts`](../server/services/document-parser.ts) produce `extractedText`, páginas y `extractionStatus` | Reutilizar ese texto como fuente canónica. Mantener sus límites y su comportamiento `no_text`; no reextraer el PDF. |
| [`server/db/schema.ts`](../server/db/schema.ts) define ejecuciones, bloques y menciones de entidades | Activar las tablas mediante la migración PostgreSQL explícita `0007_entities.sql`. |
| [`server/app.ts`](../server/app.ts) gestiona el ciclo de vida del servidor | Arrancar y detener el procesador con la API, recuperando trabajos interrumpidos y cerrando el proceso Python ordenadamente. |
| [`src/api.ts`](../src/api.ts) contiene los contratos de lectura | Añadir tipos y lectura de estado/resultados desde rutas nuevas, sin alterar los contratos de documentos o extractos. |
| [`src/LibrarySidebar.tsx`](../src/LibrarySidebar.tsx) muestra la biblioteca | Añadir estados de procesamiento y enlazar con la sección de entidades del documento. |
| [`src/main.tsx`](../src/main.tsx) coordina paneles y la localización de pasajes en PDF/texto | Añadir «Entidades», selección y navegación por menciones; compartir la localización sin mezclarla con la selección de subrayados o resultados del chat. |
| [`src/ZoteroReaderHost.tsx`](../src/ZoteroReaderHost.tsx) y [`src/zotero-frame.ts`](../src/zotero-frame.ts) admiten navegación por offsets | Verificar y completar el resaltado temporal y su limpieza; el salto actual no garantiza por sí solo el comportamiento visual requerido. |
| [`src/zotero-annotations.ts`](../src/zotero-annotations.ts) convierte rangos canónicos y posiciones PDF | Reutilizar la validación y tratar explícitamente repeticiones ambiguas, sin guardar anclas de anotación para las entidades. |

**Integración Python recomendada:** proceso local persistente gestionado por
Node, con mensajes JSON delimitados por líneas a través de stdin/stdout y logs
por stderr. Mantendría los modelos cargados entre trabajos y evitaría otro
servidor HTTP. El protocolo incluiría identificador de solicitud, versión,
límites, errores y plazos; ante un bloqueo se reiniciaría el proceso y se
recuperaría el trabajo desde PostgreSQL. spaCy es una biblioteca Python, por lo
que este proceso sería una dependencia nueva de ejecución.
[Repositorio oficial de spaCy](https://github.com/explosion/spacy).

Se empezaría con un documento en ejecución y bloques acotados, para controlar
memoria y no bloquear Express. Se usaría `nlp.pipe` para procesar lotes y se
mantendrían los componentes requeridos por NER; solo se desactivarían otros tras
comprobar sus dependencias. El texto se procesa localmente; después de instalar
los modelos no requiere enviar el PDF a un proveedor externo.
[Procesamiento con spaCy](https://spacy.io/usage/processing-pipelines#processing).

## Guardado, posiciones y recuperación

La cola debe existir en PostgreSQL. Lanzar una promesa tras responder al upload
no basta: un reinicio entre el guardado y el lanzamiento perdería el análisis.
Documento y trabajo se confirmarían juntos; el procesador consultaría la cola.

| Registro propuesto | Datos principales |
| --- | --- |
| Ejecución por documento | ID, documento, huella del texto y páginas, versión del recorrido, idioma/detector, modelo y versión, estado, progreso, intentos, motivo/error y fechas. |
| Reclamación del trabajo | Propietario, token de ejecución, heartbeat y vencimiento del bloqueo. Un trabajador antiguo no puede escribir después de que otro recupere el trabajo. |
| Bloques de la ejecución | ID estable, rango original, estado y resultado validado. Los reintentos conservan bloques completos compatibles. |
| Mención | ID, ejecución, texto literal, etiqueta original, categoría de presentación, inicio y fin globales, y página o rango de páginas. |

Estados previstos: `pending`, `processing`, `completed`, `skipped`, `failed`.
Un fallo transitorio vuelve a `pending` con espera y presupuesto limitado de
intentos; uno permanente pasa a `failed`. Falta de texto e idioma no admitido
son motivos de `skipped`. El documento conserva su `extractionStatus` actual:
la extracción del texto y el análisis de entidades tienen estados independientes.

Reglas que deberá respetar la implementación:

1. **Texto intacto.** Trabajar con segmentos del texto guardado, sin normalizar
   espacios, guiones o saltos antes del análisis. Usar bloques por párrafos con
   contexto solapado y un límite seguro de tamaño; definir una regla estable de
   pertenencia y deduplicación para los bordes. No cortar páginas de forma que
   se descarte toda entidad que cruce un salto de página.
2. **Posiciones compatibles.** Python cuenta caracteres Unicode y JavaScript
   utiliza unidades UTF-16. Convertir las posiciones de spaCy antes de sumarlas
   al inicio del bloque. El fin es exclusivo y debe cumplirse
   `extractedText.slice(startOffset, endOffset) === mention.text`, también con
   emojis o caracteres fuera del plano básico anteriores a la mención. Calcular
   páginas a partir del mapa original, no de una predicción de spaCy.
3. **Identidad estable.** Evitar duplicados mediante ejecución, rango y etiqueta.
   Agrupar solo variantes superficiales conservadoras del mismo texto y tipo
   dentro del documento; mantener todas las apariciones literales. No fusionar
   automáticamente alias, siglas ni menciones de distintos documentos.
4. **Resultado completo verificable.** Guardar bloques parciales internamente;
   publicar la lista cuando todos estén validados y persistidos. El progreso
   cuenta texto único, sin duplicar el solapamiento. Un fallo no se convierte
   en una lista vacía presentada como completa. No inventar una puntuación de
   confianza a partir de las etiquetas NER.
5. **Reanudación e idempotencia.** Una restricción única por documento y clave
   de análisis evita crear el mismo trabajo dos veces. La clave incorpora texto,
   páginas, detector/idioma, modelo y versiones del recorrido. Abrir o consultar
   no crea trabajo; una nueva versión de análisis requiere una política explícita.
6. **Borrado seguro.** Vincular ejecuciones y menciones al documento con borrado
   en cascada. Si se elimina durante el análisis, detener su trabajo e impedir
   que un resultado tardío recree datos. No duplicar el texto en logs.

## Lectura desde la interfaz

Se propone una ruta nueva de estado y otra de menciones paginadas:

- `GET /api/documents/:id/entities/status`: estado, progreso, motivo/error e
  identificación de la versión del análisis.
- `GET /api/documents/:id/entities`: entidades agrupadas y apariciones paginadas
  de la ejecución publicada, con orden estable y sin mezclar versiones.

El contrato de lectura deberá concretar ID de ejecución y de entidad agrupada,
nombre/tipo, total de entidades y total de menciones por entidad. Cada aparición
incluirá ID, texto literal, offsets UTF-16, página o rango de páginas y contexto
(guardado o calculado desde el texto canónico). La paginación permitirá recorrer
las menciones de una entidad en orden documental, conservando el total y la
misma ejecución; no se calculará «N» con el tamaño de una página de resultados.
Si una ejecución deja de estar disponible, la UI recargará el resultado y limpiará
la selección en lugar de combinar menciones de versiones distintas.

Los contratos nuevos fueron autorizados el 21 de diciembre; su forma concreta
se documenta abajo. Las rutas de lectura no
arrancan procesos. La interfaz consultaría por lotes los estados de los documentos
visibles con una frecuencia acotada, deteniéndose en estados terminales, al ocultar
la pestaña o desmontar la vista. Para bibliotecas grandes se concretaría una
lectura agrupada de estados, evitando una petición permanente por cada archivo.
Al volver a la aplicación consultaría el estado ya persistido.

## Orden de implementación y comprobación

1. **Cerrar decisiones pendientes:** el alcance acordado es personas,
   organizaciones y lugares con spaCy, con pestaña «Entidades» y clic/resaltado
   según lo descrito arriba. Propuesta MVP aún por validar: PDF nuevos y español
   e inglés. Los PDF anteriores
   quedarían como «Sin analizar»; un procesamiento histórico sería una operación
   aparte que reutiliza el texto guardado, sin reextraer originales.
2. **Validar spaCy localmente:** preparar dependencias y modelos fijados tras
   autorización, elegir detector de idioma y medir precisión, memoria y duración
   en PDF sintéticos o autorizados. Comparar modelos mayores solo si los pequeños
   no alcanzan la calidad necesaria. No fijar una promesa de segundos sin medir.
3. **Implementar persistencia y disparador:** migración, trabajo transaccional
   desde la carga, reclamación, recuperación, reintentos y borrado. Aplicar
   migraciones en una base compartida requiere autorización explícita.
4. **Integrar el proceso Python:** protocolo, bloques, conversión UTF-16,
   validación literal, modelos persistentes y publicación atómica.
5. **Añadir lectura e interfaz:** acordar las rutas, implementar paginación,
   estados en biblioteca y tabla en la pestaña «Entidades». Integrar clic,
   contador y navegación con resaltado temporal en PDF y texto; validar el
   comportamiento del lector antes de dar por terminada la interacción.
6. **Verificar el recorrido:** pruebas de API/cola con proveedor simulado y
   PostgreSQL aislado; prueba real separada con spaCy y un corpus pequeño
   anotado. El modo demo/mock usa datos simulados identificados, sin fingir que
   se ha ejecutado spaCy.

### Plan técnico de la interacción

Estos pasos detallan el punto 5; no sustituyen la persistencia ni el procesador.
Antes de construir la extracción se puede validar la interacción con menciones
sintéticas identificadas como mock y documentos de prueba, sin llamadas de pago.

| Paso | Archivos o área prevista | Entrega y comprobación |
| --- | --- | --- |
| 1. Comprobar el lector | `src/ZoteroReaderHost.tsx`, `src/zotero-frame.ts`, `src/zotero-annotations.ts`, `src/zotero-reader-bridge.ts` | Probar navegación por offsets con menciones cortas y repetidas. Determinar si la API disponible produce un resaltado temporal y permite limpiarlo; no suponer que `navigate` basta. Mantener intacta la navegación de subrayados y chat. |
| 2. Concretar lectura | `src/api.ts` y rutas/servicio nuevos de entidades en `server/` | Acordar antes de editar los contratos nuevos: agrupación, totales, identidad de ejecución y paginación por entidad. Respuestas vacías, omitidas y fallidas se distinguen. |
| 3. Construir el panel | Componente de entidades nuevo en `src/`, integrado desde `src/main.tsx`; estilos en `src/reader.css` si hacen falta | Tabla con componentes existentes, tipo, menciones, estado y controles accesibles. Selección de entidad/mención separada de anotaciones y chat, con cancelación y descarte de respuestas obsoletas. |
| 4. Localizar y limpiar | `src/main.tsx`, host y frame Zotero | Resaltar el rango activo en PDF y texto, retirar el anterior y limpiar al salir. En PDF ambiguo, página/contexto y acceso a texto; ninguna escritura de highlights ni anclas. El texto y los offsets canónicos no se alteran. |
| 5. Integrar y verificar | Pruebas focalizadas de entidades y recorrido del lector | Conectar resultados publicados del procesador. Verificar paginación, clic/teclado, repeticiones, limpieza, cambio rápido de documento y coexistencia con subrayados; pruebas API con PostgreSQL aislado. |

Si el lector no ofrece la capacidad necesaria, se evaluará primero el mecanismo
de integración existente. Una adaptación de Zotero usaría el flujo de parches
fuente y build del proyecto, nunca una edición de bundles o artefactos generados.
Instalar spaCy/modelos, modificar configuración, cambiar contratos o aplicar
migraciones compartidas requiere la autorización correspondiente antes de hacerlo.

Criterios de aceptación de la feature:

- Subir dos PDF y no abrir ninguno produce dos trabajos y resultados guardados.
- Cerrar la pestaña no interrumpe el servidor; reiniciarlo recupera pendientes
  y bloqueos caducados sin duplicar menciones ni aceptar escrituras antiguas.
- Un error NER no cambia la respuesta exitosa de importación ni impide leer el PDF.
- Sin texto, idioma no admitido, fallo y cero entidades tienen resultados distintos.
- Las apariciones coinciden literalmente con el texto, con pruebas de Unicode,
  repeticiones, límites de bloque y saltos de página.
- Pulsar una entidad abre y resalta su primera aparición; anterior/siguiente
  recorren todas sus menciones, incluso si requieren otra página de la API,
  manteniendo el contador y la ejecución correctos.
- El resaltado temporal funciona en PDF y texto y se limpia al cambiar de
  aparición, entidad, panel o documento, sin crear ni modificar anotaciones.
- Las repeticiones en una página no llevan a otra coincidencia. Una posición PDF
  ambigua muestra página/contexto y permite localizar el rango en texto.
- Clic y teclado permiten el mismo recorrido; respuestas tardías no resaltan
  entidades del documento anterior ni sustituyen la selección más reciente.
- Un PDF mixto con páginas sin texto no se presenta como completamente analizado:
  se informa de las páginas sin texto extraíble y de que la cobertura es textual.
- Borrar durante el procesamiento no deja menciones huérfanas ni resucita datos.
- La lectura de entidades no altera subrayados, anotaciones, conversaciones ni
  la selección de extractos. Su eventual uso para buscar o responder sería otro
  cambio, con evaluación propia.

## Decisiones para tu revisión

| Decisión | Propuesta inicial |
| --- | --- |
| ¿Qué entidades quieres? | Acordado: personas, organizaciones y lugares con spaCy. Conceptos científicos fuera del MVP. |
| ¿Dónde consultarlas? | Pestaña «Entidades» junto a subrayados y conversación; estado en biblioteca. |
| ¿Qué ocurre al clicar? | Primera aparición con resaltado temporal, contador y anterior/siguiente; página/contexto y acceso a texto si el PDF no admite localización precisa. |
| ¿Qué idiomas primero? | Español e inglés, con omisión explícita si el idioma no es compatible. |
| ¿Qué hacer con los PDF ya cargados? | Sin carga automática al abrirlos. El usuario ha autorizado una carga histórica explícita el 21 de diciembre, reutilizando el texto guardado. |
| ¿Cuándo mostrar la lista? | Al terminar todo el análisis; mientras tanto, estado y progreso. |

**Verificación histórica de la propuesta del 20 de diciembre:** inspección estática de los archivos enlazados
y consulta de la documentación oficial de spaCy. No se ha instalado spaCy,
ejecutado inferencia, modificado la API ni aplicado migraciones. Las pruebas y
mediciones descritas son trabajo pendiente de implementación.

**Verificación de la revisión inicial del 21 de diciembre:** revisión del nodo de
Figma y lectura estática de `src/main.tsx`, host, frame y conversión de posiciones
del lector. Solo se modifica este documento; no se han ejecutado pruebas de
aplicación ni validado aún el resaltado temporal en un PDF real.

## Implementación inicial y activación

Archivos principales:

- `server/services/entities-core.ts`: bloques de hasta 16.000 unidades UTF-16,
  con contexto de 512 unidades a cada lado, huella del texto/páginas y validación
  literal de menciones. Los bordes respetan pares sustitutos de Unicode.
- `server/services/entity-ner.py` y `entities-python.ts`: proceso persistente
  JSON-lines, modelos cargados bajo demanda, detección local y límite de 90 s
  por solicitud. No se descargan modelos ni se envía texto fuera durante el análisis.
- `server/services/entities-queue.ts`: un documento por trabajador, reclamación
  con bloqueo de fila y token, lease de 120 s con heartbeat, hasta tres intentos,
  bloques persistidos y publicación mediante estado `completed`. Una ejecución
  inicial por documento; no hay reprocesamiento ni carga histórica implícitos.
- `server/routes/library.ts`: documento y trabajo se guardan en la misma
  transacción. Solo los PDF nuevos se encolan. La respuesta 201 no cambia.
- `server/routes/entities.ts`: consulta sin disparar análisis. Los resultados
  parciales de bloques no se exponen como entidades completas.
- `src/EntitiesPanel.tsx`, `RemoteEntitiesPanel.tsx`, `entities.ts` y
  `use-entity-statuses.ts`: panel, estados, lectura paginada y navegación con
  cancelación. La biblioteca consulta estados en lotes de hasta 50 documentos
  de carpetas visibles y deja de sondear los estados terminales.
- `src/main.tsx`, host/frame de Zotero y `scripts/patch-zotero.mjs`: integración
  con el lector, resaltado de la aparición activa y limpieza sin guardar anotaciones.
  El documento de ejemplo usa un fixture explícito de Austin/Searle, marcado como
  datos de prueba; no pretende ser una extracción de spaCy.

Contratos implementados:

| Ruta GET | Parámetros y respuesta |
| --- | --- |
| `/api/documents/:id/entities/status` | `runId`, `state`, `completedChars`, `totalChars`, `reason`, `language`, `model`, `modelVersion`, `missingPages`, `mock`. Sin ejecución: `state: not_analyzed`, `runId: null`. |
| `/api/entities/status?documentIds=id1,id2` | Hasta 50 UUID; devuelve estado resumido de documentos existentes: `documentId`, `runId`, `state`, `mock`. |
| `/api/documents/:id/entities?runId=…&offset=0&limit=50` | Ejecución completa obligatoria. Devuelve `runId`, `total`, `groupTotals: { priority, secondary }`, `entities` y `nextOffset`. Cada entidad conserva `id`, `name`, `category`, `mentionCount` y añade `group: priority | secondary`. Orden global antes de paginar. |
| `/api/documents/:id/entities/:entityId/mentions?runId=…&offset=0&limit=50` | Devuelve `runId`, `entityId`, `total`, `mentions`, `nextOffset`. Cada mención incluye ID, texto, etiqueta, categoría, offsets, página inicial/final y contexto. |

La ampliación compatible de grupos y contadores fue aprobada por el usuario el
21 de diciembre de 2026. La priorización es un modelo de lectura derivado: no
cambia el esquema persistido ni ejecuta NER de nuevo. `entities-priority.ts`
clasifica todas las menciones de la ejecución publicada antes de paginar:

- Prioritarias: al menos dos menciones en el cuerpo. Orden por número de bloques
  de presencia, frecuencia en el cuerpo, primera posición e ID.
- Secundarias: una mención en el cuerpo, seguida de las exclusivamente
  bibliográficas; orden cronológico de primera aparición e ID.
- Bloques de 2.000 unidades UTF-16 de cuerpo consecutivas, sin solapamiento,
  descontando intervalos bibliográficos. Cada entidad cuenta una vez por bloque.
- Se confirman encabezados bibliográficos independientes con al menos dos líneas
  de referencia (autor o entrada numerada y año/DOI), próximas al encabezado
  (primeras 16 líneas no vacías). Se descartan índices con puntos o número de
  página inmediato. Se termina ante otra sección numerada o encabezados
  reconocidos, incluidos apéndices. La normalización se hace solo en una copia;
  los intervalos conservan coordenadas originales.
- Ante ambigüedad, todo sigue contando como cuerpo. Esta heurística puede no
  reconocer referencias con otros formatos, títulos de sección no reconocidos
  o entradas partidas entre líneas. No pretende medir importancia científica.
- `mentionCount` y la navegación incluyen también las menciones bibliográficas.
  Los totales de grupo son globales; no dependen de las páginas cargadas.
- El panel conserva las dos tablas, explica cada criterio y distingue un grupo
  vacío de otro todavía sin cargar. Se omite la columna de conexiones: no se
  calculan relaciones en este alcance.

Las dos listas aceptan límites de 1–100 y orden estable. Una ejecución incorrecta
o no publicada devuelve 409; no se mezclan versiones. El panel carga páginas de
50 menciones según se recorren, con contador basado en el total persistido.

La primera detección usa hasta 60.000 unidades del inicio; cada bloque significativo
se comprueba de nuevo antes del NER para detectar incompatibilidades posteriores.
Los documentos claramente mixtos se omiten; no se promete detectar toda mezcla
de idiomas ni toda entidad que el modelo pudiera perder, especialmente nombres
de longitud superior al contexto de solapamiento.

Preparación local autorizada en esta sesión:

```sh
/opt/homebrew/bin/python3.11 -m venv .validation/entities-venv
.validation/entities-venv/bin/pip install -r server/requirements-entities.txt
npm run build:zotero
```

En otras máquinas, usar Python compatible con spaCy y establecer `ENTITIES_PYTHON`
al ejecutable de su entorno. El servidor usa esa variable si existe; en este
checkout reconoce el entorno `.validation/entities-venv`, y en su ausencia usa
`python3`. Las versiones principales, detector y modelos están fijados en
`server/requirements-entities.txt`.

**Migración aplicada a la base de la aplicación tras autorización:**
`server/db/postgres-migrations/0007_entities.sql`. Se comprobó que era la única
migración pendiente y que no había investigaciones activas; las tres tablas de
entidades quedaron creadas en una transacción. No se aplicaron otras migraciones.
La API se reinició y se verificaron `/api/health` y la consulta agrupada de estados
con respuesta 200; el frontend siguió activo. El arranque no aplica migraciones.
Sin ella no se activa la cola y la lectura devuelve 503 con un mensaje explícito,
sin bloquear la importación existente. Tras la migración autorizada hay que
reiniciar la API. Abrir un PDF anterior no lo encola; para analizarlo se requiere
la operación histórica explícita descrita abajo, autorizada por el usuario.
Los trabajos mock y reales están separados y solo los reclama un trabajador del
mismo modo. No se ha modificado la configuración ni ningún archivo `.env`.

La comprobación y aplicación dirigida se pueden reproducir, desde `server/`,
con `node --import tsx scripts/migrate-entities.ts` y, únicamente con autorización,
`node --import tsx scripts/migrate-entities.ts --apply`. Este comando usa la
configuración normal de ejecución del servidor, no imprime credenciales ni
documentos y rechaza aplicar la migración si faltan migraciones anteriores.

### Carga histórica autorizada

El usuario solicitó procesar también los documentos anteriores. Se añadieron
`server/services/entities-backfill.ts` y `server/scripts/backfill-entities.ts`.
El comando, desde `server/`, es:

```sh
node --import tsx scripts/backfill-entities.ts
node --import tsx scripts/backfill-entities.ts --apply --wait
```

Sin `--apply` solo informa de recuentos. Con autorización, crea ejecuciones reales
para los PDF sin ejecución previa, en transacciones por documento y con protección
contra duplicados concurrentes. Reutiliza texto, páginas y offsets persistidos;
no reextrae ni modifica originales, anotaciones o resultados existentes.

La primera ejecución encontró tres PDF sin analizar. Los tres se omitieron por
el filtro inicial de idioma mixto. Un diagnóstico local sin imprimir texto mostró
inglés dominante y etiquetas espurias en fragmentos breves. Se corrigió esa
comprobación con ventanas y se versionó la clave de análisis. El reintento
`--apply --retry-mixed --wait` afecta únicamente a ejecuciones reales omitidas por
`mixed_language` con cero progreso, sin menciones ni bloques completos; conserva
sus IDs y bloques. No reemplaza análisis publicados ni trabajo parcial validado.

La prueba `entities-backfill.test.ts` verifica conservación de documentos,
ejecución repetida/concurrente, exclusión de archivos no PDF y reintento acotado.
Seis pruebas Python cubren offsets y regresión del filtro de idioma; el typecheck
del backend y las pruebas de carga histórica y bloques pasan.

**Resultado ejecutado:** los tres PDF históricos finalizaron con estado
`completed`, sin trabajos pendientes ni errores, con 2.046 menciones guardadas
en total. Se utilizó spaCy real en modo local. Puede ser necesario recargar la
interfaz si estaba mostrando un estado terminal previo a esta operación externa.

Comprobaciones reproducibles sin datos de la aplicación:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s server/tests -p entity_ner_test.py
npm --prefix server run check
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test npm --prefix server test -- entities-core.test.ts entities-api.test.ts reader-annotations.test.ts
node scripts/verify-entities.mjs
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test server/node_modules/.bin/tsx scripts/verify-entities-live.mts
```

La base de estas pruebas es PostgreSQL local dedicado, con esquemas aislados.
El segundo script de navegador ejecuta spaCy real sobre un PDF sintético; el
primero solo comprueba interacción con datos demo. La build frontend se valida
con `./node_modules/.bin/vite build --outDir .validation/entities-build --emptyOutDir false`
para respetar la restricción de no escribir en `dist/`.

**Resultados ejecutados el 21 de diciembre:** cinco pruebas Python y catorce
pruebas Vitest (entidades y compatibilidad de anotaciones) pasan. Pasan el
typecheck del backend, la build frontend en `.validation`, las verificaciones
de offsets del lector y Zotero y las dos pruebas de navegador. La prueba real
ha extraído 56 menciones de Microsoft en dos páginas de un PDF sintético y ha
comprobado paginación, rango visible, resaltado PDF que supera los dos segundos,
limpieza y vista de texto, sin crear subrayados. Captura de revisión local:
`.validation/entities-pdf.png`.

Una comprobación adicional con `tsc` sobre `src/main.tsx` no pasa: el checkout no
tiene `@types/react`/`@types/react-dom` instalados en la raíz y aparecen errores
de tipos también en componentes existentes. No se han añadido paquetes npm ni
cambiado configuración para resolver ese problema. La build no se presenta como
un typecheck frontend exitoso. Sigue pendiente evaluar calidad NER, cobertura
multilingüe y consumo con un corpus académico autorizado; el PDF sintético valida
el funcionamiento, no la precisión general del modelo.
