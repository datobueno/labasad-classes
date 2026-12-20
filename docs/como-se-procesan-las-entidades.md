# Cómo procesaría GoodPoint las entidades de un PDF

**Propuesta para revisar · 20 de diciembre de 2026 · Sin implementar.**

Al subir un PDF, GoodPoint guardaría el documento y pondría en marcha la
detección de entidades automáticamente. **No haría falta abrirlo, entrar en una
sección ni pulsar un botón.** El usuario podría seguir trabajando mientras se
analiza en segundo plano. Al abrirlo después, encontraría el resultado guardado
o su estado de procesamiento.

Este documento sigue el formato del [diagrama de extractos](como-se-seleccionan-los-extractos.md).
Las tablas, rutas y archivos nuevos que aparecen aquí son propuestas; todavía
no forman parte de la aplicación.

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
| Se selecciona una aparición | Se intenta localizar su texto en el lector usando los mecanismos existentes. Si el PDF no permite una correspondencia precisa, se ofrece la página y el contexto sin inventar una posición gráfica. |
| No se detectan entidades | «No se han detectado entidades», únicamente después de revisar todo el texto disponible. |
| El PDF no contiene texto extraíble | «No se pueden detectar entidades: el PDF no tiene texto extraíble». El OCR queda fuera de esta primera versión. |
| Falla el análisis | «No se pudieron procesar las entidades». El PDF sigue disponible; los fallos temporales tienen reintentos automáticos limitados. |

Propuesta de interfaz: estado discreto en la fila de la biblioteca y una sección
«Entidades» en el documento. La ubicación visual exacta queda pendiente de tu
opinión. No se crean subrayados del usuario automáticamente.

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

Propongo empezar evaluando `es_core_news_sm` y `en_core_web_sm` en CPU.
Son candidatos, no una elección final de calidad: sus dominios de entrenamiento
son noticias y textos web, respectivamente, y habría que medir su comportamiento
en PDF académicos. Se fijarían versiones compatibles de spaCy y de los modelos.
[Modelo de español](https://spacy.io/models/es) y [modelo de inglés](https://spacy.io/models/en).

El idioma debe inferirse del contenido mediante un detector local que se elija y
valide en la implementación. No se usará `lang: "es"` del frontend como evidencia:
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
| [`server/db/schema.ts`](../server/db/schema.ts) no contiene entidades ni su cola | Añadir tablas propias para ejecución, bloques y menciones mediante una migración PostgreSQL explícita. |
| [`server/app.ts`](../server/app.ts) gestiona el ciclo de vida del servidor | Arrancar y detener el procesador con la API, recuperando trabajos interrumpidos y cerrando el proceso Python ordenadamente. |
| [`src/api.ts`](../src/api.ts) contiene los contratos de lectura | Añadir tipos y lectura de estado/resultados desde rutas nuevas, sin alterar los contratos de documentos o extractos. |
| [`src/LibrarySidebar.tsx`](../src/LibrarySidebar.tsx) muestra la biblioteca | Añadir estados de procesamiento y enlazar con la sección de entidades del documento. |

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

Son **contratos por acordar antes de implementarlos**. Las rutas de lectura no
arrancan procesos. La interfaz consultaría por lotes los estados de los documentos
visibles con una frecuencia acotada, deteniéndose en estados terminales, al ocultar
la pestaña o desmontar la vista. Para bibliotecas grandes se concretaría una
lectura agrupada de estados, evitando una petición permanente por cada archivo.
Al volver a la aplicación consultaría el estado ya persistido.

## Orden de implementación y comprobación

1. **Acordar alcance:** categorías, idiomas, ubicación de la lista y tratamiento
   de documentos anteriores. Propuesta MVP: PDF nuevos, personas/organizaciones/
   lugares, español e inglés, lista dentro del documento. Los PDF anteriores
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
   estados en biblioteca y lista con navegación a las apariciones.
6. **Verificar el recorrido:** pruebas de API/cola con proveedor simulado y
   PostgreSQL aislado; prueba real separada con spaCy y un corpus pequeño
   anotado. El modo demo/mock usa datos simulados identificados, sin fingir que
   se ha ejecutado spaCy.

Criterios de aceptación de la feature:

- Subir dos PDF y no abrir ninguno produce dos trabajos y resultados guardados.
- Cerrar la pestaña no interrumpe el servidor; reiniciarlo recupera pendientes
  y bloqueos caducados sin duplicar menciones ni aceptar escrituras antiguas.
- Un error NER no cambia la respuesta exitosa de importación ni impide leer el PDF.
- Sin texto, idioma no admitido, fallo y cero entidades tienen resultados distintos.
- Las apariciones coinciden literalmente con el texto, con pruebas de Unicode,
  repeticiones, límites de bloque y saltos de página.
- Un PDF mixto con páginas sin texto no se presenta como completamente analizado:
  se informa de las páginas sin texto extraíble y de que la cobertura es textual.
- Borrar durante el procesamiento no deja menciones huérfanas ni resucita datos.
- La lectura de entidades no altera subrayados, anotaciones, conversaciones ni
  la selección de extractos. Su eventual uso para buscar o responder sería otro
  cambio, con evaluación propia.

## Decisiones para tu revisión

| Decisión | Propuesta inicial |
| --- | --- |
| ¿Qué entidades quieres? | Personas, organizaciones y lugares; conceptos científicos requieren ampliar el alcance. |
| ¿Dónde consultarlas? | Estado en biblioteca y sección «Entidades» dentro del documento. |
| ¿Qué idiomas primero? | Español e inglés, con omisión explícita si el idioma no es compatible. |
| ¿Qué hacer con los PDF ya cargados? | No procesarlos automáticamente en el MVP; acordar después una carga histórica. |
| ¿Cuándo mostrar la lista? | Al terminar todo el análisis; mientras tanto, estado y progreso. |

**Verificación de esta propuesta:** inspección estática de los archivos enlazados
y consulta de la documentación oficial de spaCy. No se ha instalado spaCy,
ejecutado inferencia, modificado la API ni aplicado migraciones. Las pruebas y
mediciones descritas son trabajo pendiente de implementación.
