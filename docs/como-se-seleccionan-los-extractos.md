# Cómo selecciona GoodPoint los extractos literales

Estado documentado: 20 de diciembre de 2026.

La ruta Nomic local usa ahora preparación e índices persistentes, con diseño Docling opcional y tarjetas en orden del documento. Véase [Nomic local](nomic-local.md). Los diagramas generativos siguientes describen el recorrido GPT OSS conservado.

[Abrir la explicación visual anterior: ventanas completas](como-se-seleccionan-los-extractos.html).

El modelo decide qué pasajes responden a la pregunta. GoodPoint recupera sus
palabras del texto guardado, conserva sus posiciones y prepara las tarjetas.
El modelo no redacta el contenido de las citas.

El diagrama incorpora la **selección de ideas completas**, con frases y partes
literales, grupos de tarjetas, contexto comparativo, cobertura y continuación de
revisiones parciales. Se conservan la entrega progresiva, el guardado y la cancelación. La calidad temática del
modelo real todavía requiere evaluación; las comprobaciones funcionales utilizan
proveedores simulados.



```mermaid
sequenceDiagram
  autonumber
  actor U as Usuario
  participant UI as Ask / Tarjetas
  participant GP as GoodPoint
  participant DB as Almacenamiento
  participant M as Modelo

  U->>UI: Hace una pregunta o pulsa Continuar revisión
  UI->>GP: Envía pregunta, selección, permisos y revisión anterior si continúa
  GP->>GP: Valida consentimiento, documento, selección y conversación
  opt Continuación explícita de una revisión parcial
    GP->>DB: Recupera el checkpoint del mismo documento y conversación
    DB-->>GP: Tarjetas, bloques y explicaciones pendientes
    GP->>GP: Exige revisión fallida compatible y pregunta y selección originales, sin web
    Note over GP,DB: El resultado parcial no se trata como caché completa
  end
  GP->>DB: Recupera texto guardado y páginas originales
  DB-->>GP: Texto canónico y posiciones
  GP->>GP: Prepara lectura del cuerpo y notas separadas, con mapa al original
  GP->>GP: Delimita frases y partes entre páginas y prepara bloques estables
  GP->>GP: Calcula la clave y valida compatibilidad del checkpoint si continúa
  Note over GP,DB: Clave: texto, páginas, pregunta, selección, modelo, prompt y segmentación
  GP->>DB: Busca una revisión completa con la misma clave
  DB-->>GP: Resultado de la búsqueda
  Note over GP,DB: Si continúa, utiliza el checkpoint e ignora la caché encontrada
  Note over UI,GP: Mientras la petición sigue abierta, Ask consulta el progreso cada 500 ms<br/>Las tarjetas se leen del seguimiento persistido

  alt Existe una revisión completa válida y no es una continuación
    GP->>GP: Reconstruye las partes literales del original
    GP->>DB: Guarda las tarjetas en la nueva conversación
    GP-->>UI: Envía tarjetas y revisión completa
  else Revisión nueva o continuación
    GP->>GP: Conserva tarjetas previas y salta bloques completados
    GP-->>UI: Revisando documento, con cobertura por páginas y bloques
    loop Por cada bloque pendiente, con concurrencia limitada
      alt Selección del bloque todavía sin validar
        GP->>M: Envía pregunta, selección, frases, páginas y criterios de completitud
        M->>M: Selecciona desarrollo, comparación y conclusión pertinentes
        loop Por cada rango con metadatos de grupo
          M-->>GP: Transmite límites, relación, papel y necesidad de contexto
          GP->>GP: Valida el objeto completo y acumula su grupo
          opt Grupo completo y sin contexto pendiente
            GP->>GP: Recupera partes literales y localizaciones de cada tarjeta
            GP->>DB: Guarda el grupo en una sola instantánea
            DB-->>GP: Guardado confirmado
            UI->>GP: Consulta el progreso de la conversación
            GP-->>UI: Devuelve las tarjetas confirmadas y su progreso
            Note over UI,U: Una introducción dependiente no aparece sola
          end
        end
        M-->>GP: Termina la respuesta del bloque
        GP->>GP: Valida JSON completo y composición de los grupos
        GP->>DB: Guarda selección validada y explicaciones pendientes
      else Selección ya validada en el checkpoint
        GP->>GP: Retoma las ideas pendientes sin repetir la selección
      end
      Note over GP,M: Si la selección inicial excede el contexto, subdivide el bloque y reintenta<br/>La ampliación de ideas no utiliza esta subdivisión
      opt Falta contexto anterior, desarrollo o conclusión
        loop Mientras pueda ampliarse dentro del presupuesto
          GP->>GP: Recupera frases adyacentes, también de otras páginas
          GP->>M: Reevalúa la idea con el contexto ampliado
          M-->>GP: Devuelve los rangos de la explicación
          GP->>DB: Guarda el grupo resuelto y actualiza las ideas pendientes
          Note over GP,UI: Las nuevas tarjetas estarán disponibles en la siguiente consulta
        end
      end
      GP->>DB: Marca el bloque completo tras validar y guardar todo su trabajo
      GP-->>UI: Actualiza bloques y páginas revisadas, parciales y pendientes
    end
    alt Todos los bloques y explicaciones terminaron correctamente
      GP->>GP: Espera todos los trabajadores y guardados pendientes
      GP->>DB: Guarda respuesta y estado completo en una transacción
      GP-->>UI: Revisión completa
    else Error, cancelación, plazo agotado o contexto insuficiente
      GP->>GP: Cancela las llamadas pendientes
      GP->>DB: Conserva tarjetas y checkpoint incompleto
      GP-->>UI: Revisión incompleta, resultados parciales y cobertura
      Note over UI,U: Puede continuar ante interrupciones compatibles<br/>Un cambio de texto o configuración requiere revisión nueva
    end
  end
  Note over GP,UI: Conservar orden de llegada e identidad de las tarjetas
```

**Mejora**

```mermaid
sequenceDiagram
  autonumber
  actor U as Usuario
  participant UI as Ask / Tarjetas
  participant GP as GoodPoint
  participant DB as Almacenamiento
  participant M as Modelo

  Note over GP,DB: Al incorporar el documento: preparar y guardar frases, páginas, posiciones e índices de búsqueda por palabras y significado

  U->>UI: Hace una pregunta o pulsa Continuar revisión
  UI->>GP: Envía pregunta, selección, permisos y revisión anterior si continúa
  GP->>GP: Valida consentimiento, documento, selección y conversación

  opt Continuación explícita de una revisión parcial
    GP->>DB: Recupera el checkpoint del mismo documento y conversación
    DB-->>GP: Tarjetas, bloques y explicaciones pendientes
    GP->>GP: Exige revisión fallida compatible y pregunta y selección originales, sin web
    Note over GP,DB: El resultado parcial no se trata como caché completa
  end

  GP->>DB: Recupera texto guardado, páginas, frases, posiciones e índices
  DB-->>GP: Texto canónico, posiciones y preparación guardada
  GP->>GP: Recupera lectura del cuerpo y notas separadas, con mapa al original
  GP->>GP: Recupera frases, partes entre páginas y bloques estables
  GP->>GP: Calcula la clave y valida compatibilidad del checkpoint si continúa
  Note over GP,DB: Clave: texto, páginas, pregunta, selección, modelo, prompt y segmentación
  GP->>DB: Busca una revisión completa con la misma clave
  DB-->>GP: Resultado de la búsqueda
  Note over GP,DB: Si continúa, utiliza el checkpoint e ignora la caché encontrada
  Note over UI,GP: Mientras la petición sigue abierta, Ask consulta el progreso cada 500 ms<br/>Las tarjetas se leen del seguimiento persistido

  alt Existe una revisión completa válida y no es una continuación
    GP->>GP: Reconstruye las partes literales del original
    GP->>DB: Guarda las tarjetas en la nueva conversación
    GP-->>UI: Envía tarjetas y revisión completa
  else Revisión nueva o continuación
    GP->>GP: Conserva tarjetas previas y salta bloques completados

    opt Búsqueda nueva sobre un documento preparado
      GP->>DB: Busca bloques por palabras y significado
      DB-->>GP: Devuelve bloques candidatos ordenados por pertinencia
      GP->>DB: Busca extractos anteriores relacionados
      DB-->>GP: Devuelve extractos anteriores como candidatos
      GP->>GP: Prioriza los candidatos sin excluir el resto del documento
      Note over GP,M: El modelo comprueba la pertinencia de los extractos anteriores para la nueva pregunta
    end

    GP-->>UI: Revisando documento, con cobertura por páginas y bloques

    Note over GP,M: Bloques y concurrencia ajustados mediante mediciones con el modelo real<br/>El modelo local permanece cargado cuando sea posible

    loop Por cada bloque pendiente, empezando por los priorizados y con concurrencia limitada
      alt Selección del bloque todavía sin validar
        GP->>M: Envía pregunta, selección, frases, páginas y criterios de completitud
        M->>M: Selecciona desarrollo, comparación y conclusión pertinentes
        loop Por cada rango con metadatos de grupo
          M-->>GP: Transmite límites, relación, papel y necesidad de contexto
          GP->>GP: Valida el objeto completo y acumula su grupo
          opt Grupo completo y sin contexto pendiente
            GP->>GP: Recupera partes literales y localizaciones de cada tarjeta
            GP->>DB: Guarda el grupo en una sola instantánea
            DB-->>GP: Guardado confirmado
            UI->>GP: Consulta el progreso de la conversación
            GP-->>UI: Devuelve las tarjetas confirmadas y su progreso
            Note over UI,U: Una introducción dependiente no aparece sola
          end
        end
        M-->>GP: Termina la respuesta del bloque
        GP->>GP: Valida JSON completo y composición de los grupos
        GP->>DB: Guarda selección validada y explicaciones pendientes
      else Selección ya validada en el checkpoint
        GP->>GP: Retoma las ideas pendientes sin repetir la selección
      end

      Note over GP,M: Si la selección inicial excede el contexto, subdivide el bloque y reintenta<br/>La ampliación de ideas no utiliza esta subdivisión

      opt Falta contexto anterior, desarrollo o conclusión
        loop Mientras pueda ampliarse dentro del presupuesto
          GP->>GP: Recupera frases adyacentes, también de otras páginas
          GP->>M: Reevalúa la idea con el contexto ampliado
          M-->>GP: Devuelve los rangos de la explicación
          GP->>DB: Guarda el grupo resuelto y actualiza las ideas pendientes
          Note over GP,UI: Las nuevas tarjetas estarán disponibles en la siguiente consulta
        end
      end

      GP->>DB: Marca el bloque completo tras validar y guardar todo su trabajo
      GP-->>UI: Actualiza bloques y páginas revisadas, parciales y pendientes
    end

    alt Todos los bloques y explicaciones terminaron correctamente
      GP->>GP: Espera todos los trabajadores y guardados pendientes
      GP->>DB: Guarda respuesta y estado completo en una transacción
      GP-->>UI: Revisión completa
    else Error, cancelación, plazo agotado o contexto insuficiente
      GP->>GP: Cancela las llamadas pendientes
      GP->>DB: Conserva tarjetas y checkpoint incompleto
      GP-->>UI: Revisión incompleta, resultados parciales y cobertura
      Note over UI,U: Puede continuar ante interrupciones compatibles<br/>Un cambio de texto o configuración requiere revisión nueva
    end
  end

  Note over GP,UI: Conservar orden de llegada e identidad de las tarjetas
```

El diagrama describe el recorrido documental en modo live. Una petición explícita
de pasajes, o una pregunta sin permiso web, utiliza este recorrido. Con permiso
web y sin petición explícita de pasajes se utiliza la investigación web. En modo
mock no se ejecuta la selección documental con el modelo.

La transmisión progresiva ocurre entre el modelo y el servidor. La interfaz
obtiene las tarjetas mediante consultas al seguimiento de la conversación cada
500 ms mientras la petición de investigación permanece abierta; la respuesta de
`POST /research` llega al terminar. Las flechas de progreso del diagrama resumen
ese seguimiento, no una conexión de transmisión directa a la interfaz.

La rama de entrega funciona mientras llegan grupos completos de rangos y se
revisan los siguientes bloques. Un bloque sin selecciones no crea tarjetas; la revisión
continúa. Los fragmentos de JSON recibidos no se muestran: primero se reconstruye
y valida cada rango, su papel y la composición del grupo; después se recuperan
sus partes del texto guardado. Esto requiere transmisión progresiva desde el modelo hasta la interfaz,
no solo repartir en tarjetas una respuesta que ya ha terminado.

Las tarjetas se añaden según llegan, sin esperar a pasajes anteriores del
documento ni reordenar lo que el usuario está leyendo. Cada una conserva su página
y posiciones. Se omiten duplicados exactos y se evita retirar tarjetas ya visibles
porque después llegue un intervalo que las contenga.

Hasta que todos los bloques terminen correctamente, la interfaz indica
**«Revisando documento»** y muestra el progreso. Si hay un error, cancelación o
agotamiento del plazo, las tarjetas validadas siguen disponibles como resultados
parciales y se indica **«Revisión incompleta»**. No se reutilizan como una revisión
completa. La finalización espera tanto la validación de todas las respuestas como
el guardado de todos los pasajes pendientes de entrega.

El orden previsto de las mejoras es el siguiente. El estado implementado y las
mediciones pendientes se detallan al final de este documento:

1. **Entrega progresiva:** transmitir identificadores, validar y guardar cada
   pasaje y mostrar inmediatamente su tarjeta, con identidad estable para evitar
   duplicados al reconectar o recargar.
2. **Medir:** separar carga, cola, lectura y generación; medir también cuánto tarda
   en aparecer la primera tarjeta y el intervalo entre resultados.
3. **Ajustar los bloques:** aprovechar el contexto sin recortar el documento y
   equilibrar duración total con espera inicial. Bloques mayores pueden reducir
   llamadas pero retrasar la primera tarjeta. Revisar también el límite de
   selecciones para no reducir la cobertura de resultados pertinentes.
4. **Reutilizar revisiones completas:** solo ante la misma clave y con el mismo
   texto guardado. Sus tarjetas pueden entregarse inmediatamente.
5. **Evaluar el paralelismo:** comparar una y dos inferencias, manteniendo la
   opción que mejore los tiempos sin agotar memoria ni degradar la pertinencia.

Mantener el modelo cargado durante la sesión sería una mejora adicional para
reducir arranques en frío. La entrega progresiva permite empezar a leer antes,
pero por sí sola no reduce el tiempo necesario para revisar todo el documento.

## Alcance de cada recorrido

- Pregunta documental sin web o petición explícita de pasajes: revisa todo el
  texto extraído, aunque haya una selección. La pregunta y la selección orientan
  la pertinencia; no se generan términos ni se añaden coincidencias automáticas.
  Todos los extractos devueltos deben ser elegidos por el modelo.
- Investigación web autorizada sin petición explícita de pasajes: mantiene la
  planificación, búsqueda y síntesis con referencias externas.

La selección ayuda a desambiguar el tema y no limita los pasajes revisados. La
ampliación de contexto por párrafos y primeras apariciones sigue disponible para
el recorrido web, pero no restringe la extracción documental.

## Preparación y selección

### Comportamiento anterior: ventanas completas

Antes de la selección por frases, los párrafos largos se dividían en ventanas
de hasta 1.600 caracteres, avanzando 1.400: había hasta 200 caracteres de solapamiento. Se agrupaban en bloques de hasta
3.200 caracteres de pasajes y ocho candidatos, o menos si el presupuesto
disponible lo exigía. Así, el límite de ocho selecciones permitía elegir todos los
candidatos de un bloque de párrafos cortos.

En ese recorrido anterior, el modelo recibía la pregunta, la selección y los
pasajes del bloque. Seleccionaba hasta ocho pasajes por bloque o ninguno, mediante
identificadores de ventanas completas:

```json
{"extracts":[{"passageId":1},{"passageId":2}]}
```

Ollama recibía un esquema que restringía los identificadores a los enviados en
ese bloque. GoodPoint volvía a validarlos y obtenía cada cita mediante
`textoGuardado.slice(inicio, fin)`. Calculaba las páginas a partir de las posiciones
originales; el modelo no inventaba páginas ni escribía o traducía las citas.

El servidor entrega los resultados según llegan y elimina intervalos exactamente
duplicados. La interfaz conserva las tarjetas ya visibles, incluidos intervalos
contenidos y solapamientos parciales. El resultado se guarda en la conversación.

### Base de la selección: frases focalizadas

El bloque sirve para que el modelo lea con contexto; no determina la extensión
de la cita. Se sigue revisando todo el documento, pero cada extracto contiene
únicamente las frases necesarias para desarrollar una idea pertinente.

GoodPoint delimita frases completas y les asigna identificadores y posiciones
sobre el texto guardado, sin modificarlo ni reextraer el documento. Agrupa esas
frases en bloques de hasta 3.200 caracteres y 32 frases, o menos si el presupuesto
de contexto lo exige. Usa `Intl.Segmenter` con reglas complementarias para títulos,
iniciales y continuaciones en líneas de PDF. Los límites detectados son
heurísticos y pueden fallar ante abreviaturas u OCR ambiguos.

Cada bloque comparte la última frase del anterior cuando cabe junto a la primera
frase nueva. Las frases de contexto no se cuentan dos veces en el progreso. Si el
proveedor exige bloques menores, se subdividen conservando los identificadores y
una frase compartida cuando la subdivisión puede reducir el bloque. El contexto
compartido ayuda a conservar explicaciones entre bloques, pero no garantiza captar
una idea cuya extensión exceda el contexto disponible. Una frase que por sí sola
supera el presupuesto produce un error de contexto; no se corta ni se omite para
presentar la revisión como completa.

Para cada frase, el modelo recibe instrucciones para comprobar si aporta
información concreta sobre el concepto seleccionado o responde directamente a la
pregunta. Puede elegirla si:

- Define o explica el concepto.
- Describe sus características, funcionamiento o aplicaciones.
- Lo compara con otro concepto.
- Expone una afirmación, consecuencia o debate directamente relacionado con él.

Una coincidencia de palabras no basta: se descartan las frases cuyo tema
principal sea otro. La regla de decisión es: «¿Esta frase aporta información
concreta sobre el concepto o es imprescindible para entender la cita?». Si la
respuesta es no, se excluye.

Cada pasaje empieza y termina en frases completas. No se incluye el párrafo
entero automáticamente. Una frase anterior se añade solo si aporta un sujeto,
definición o contexto imprescindible; una posterior, solo si completa o desarrolla
la misma idea. Dos frases consecutivas que formen una sola explicación se
mantienen juntas. Las ideas relevantes independientes se devuelven como pasajes
separados. Se excluyen bibliografía y notas salvo que contengan una afirmación
relevante o el usuario las solicite. La longitud depende de la idea y del
contexto necesario, sin imponer que todas las citas tengan el mismo tamaño.

En lugar de elegir una ventana completa mediante `passageId`, el modelo devuelve
rangos de frases y declara su relación, grupo y necesidad de contexto. Este es el
formato interno; todos sus campos son obligatorios:

```json
{"extracts":[{"startSentenceId":1,"endSentenceId":2,"groupId":1,"groupSize":1,"relation":"direct","role":"explanation","needsBefore":false,"needsAfter":false}]}
```

GoodPoint valida los identificadores, el orden, la pertenencia al bloque y los
metadatos obligatorios. Cada parte se recupera mediante
`textoGuardado.slice(inicio, fin)`. Si la cita es continua en una página, conserva
una sola parte; si cruza páginas o salta una nota detectada, conserva varias partes
con sus localizaciones. La interfaz las separa explícitamente con `[…]` y permite
localizar cada una. No se inventan palabras de enlace ni se presenta una unión
discontinua como una cita continua. `excerpt` es la representación compatible para
lectura; `parts` conserva las citas literales individuales.

La entrega progresiva espera a tener todos los rangos de un grupo validado y sin
contexto pendiente antes de guardarlo y mostrar sus tarjetas juntas. Se conservan
el progreso, la identidad
estable, la deduplicación exacta y el tratamiento de errores y cancelación del
flujo existente. La clave de caché incorpora la nueva versión del recorrido, el
prompt y la segmentación para no reutilizar selecciones antiguas de
ventanas completas como resultados de este método. El modelo puede devolver hasta
un rango por frase recibida (`maxExtracts`), como máximo 32 por bloque; no se obliga
a alcanzar ese número.

Por ejemplo, para el concepto *unsupervised learning*, ante este candidato:

> Unsupervised learning involves teaching the AI algorithm to operate on
> unprepared data. It requires large amounts of data and little human
> oversight. Copyright law protects original works created by humans.
> Publishers have raised concerns about AI training data.

Se seleccionaría únicamente:

> Unsupervised learning involves teaching the AI algorithm to operate on
> unprepared data. It requires large amounts of data and little human
> oversight.

Las dos últimas frases cambian de tema. Las dos primeras se mantienen juntas
porque la segunda desarrolla la explicación y depende del sujeto de la primera.

La validación automática comprueba límites, identificadores y literalidad. La
relevancia de cada frase y la necesidad del contexto siguen siendo decisiones
del modelo: delimitar por frases no garantiza por sí solo su pertinencia.

### Estado actual: completar ideas y relacionar tarjetas

Una frase que anuncia una clasificación puede ser gramaticalmente completa y no
explicar sus elementos. El prompt exige comprobar el desarrollo de tipos,
enfoques, etapas, causas y consecuencias, así como las conclusiones de las
premisas. Las señales «The first», «The second», «On the other hand» o «For
example» orientan la revisión semántica; no seleccionan texto automáticamente.

Cada rango declara `role` (`introduction`, `explanation` o `conclusion`), `relation`
(`direct` o `comparative`), `groupId`, `groupSize`, `needsBefore` y `needsAfter`.
Una introducción dependiente sin desarrollo se retiene. Si faltan frases, se
persiste la idea pendiente y se reevalúa con contexto adyacente: hasta cuatro
frases adicionales por dirección y llamada, dentro del presupuesto y del límite
de 32 frases. Solo se realizan llamadas adicionales para ideas que necesitan
contexto. El modelo puede ampliar, dividir o descartar la selección.

Los grupos se publican en una única instantánea, con sus partes y localizaciones.
Las tarjetas comparativas llevan «Contexto comparativo» y las tarjetas de una misma
explicación incluyen enlaces entre ellas. Una cita ya visible puede pertenecer a
más de un grupo: se actualizan sus relaciones sin duplicarla ni cambiar su orden.
La completitud semántica sigue dependiendo del modelo; el servidor comprueba la
composición declarada y evita publicar introducciones aisladas.

El orden de lectura es una vista derivada: no cambia el texto almacenado ni sus
offsets. Los límites de página no fuerzan el final de una frase. Se excluyen del
cuerpo encabezados o pies breves repetidos en al menos tres páginas y numeración
con una secuencia consistente. Las notas bibliográficas inequívocas al pie se
revisan en una vía separada; siguen siendo seleccionables si aportan afirmaciones
pertinentes. Las estructuras ambiguas se conservan. Como el texto guardado no
contiene geometría, esto no garantiza resolver columnas, todo tipo de notas u OCR
complejo. No se reextraen ni se sustituyen documentos existentes.

Si la explicación no puede completarse dentro del contexto disponible, la
investigación queda incompleta (`INCOMPLETE_DOCUMENT_IDEA`), conserva lo confirmado
y no publica la introducción pendiente. La interfaz señala la limitación; no
ofrece repetir una ampliación que ya alcanzó ese límite.

### Cobertura y continuación

`documentReview` registra bloques estables con sus frases, páginas, estado y si la
selección del bloque ya fue validada. También registra ideas pendientes y
`pageCoverage` con páginas completadas, parcialmente revisadas y pendientes. El
contador de bloques completados no sustituye ese registro: dos llamadas pueden
terminar fuera de orden.

«Continuar revisión» envía `resumeResearchId` a `POST /research`, manteniendo su
respuesta anterior. Requiere consentimiento vigente para el modelo, la misma
conversación y documento, y la pregunta y selección originales; la búsqueda web
permanece desactivada. Se crea una investigación nueva que referencia la anterior
mediante `resumedFrom`. El checkpoint original no se modifica.

Se validan la clave, las versiones, el plan de bloques y los límites de las citas.
Se reconstruyen las tarjetas originales, se saltan los bloques completados y se
retoman las ideas pendientes de una selección ya validada. Si la respuesta de un
bloque quedó interrumpida antes de validarse, se vuelve a revisar ese bloque sin
duplicar tarjetas. Una nueva ejecución recibe su propio plazo y métricas; las
llamadas de las ejecuciones anteriores permanecen en sus respectivos registros.

Una revisión parcial nunca es caché completa. Las revisiones antiguas sin este
checkpoint no se pueden continuar. Si cambian el texto, el modelo, el prompt o la
configuración que forma la clave, se exige iniciar una revisión nueva. Haber
procesado todo el documento tampoco garantiza encontrar toda la evidencia
pertinente: la interfaz distingue finalización del recorrido de exhaustividad
semántica.

## Ejemplo histórico: Hutchinson (antes del cambio de alcance)

Pregunta: «¿Qué problema de rendición de cuentas identifica y qué solución
propone?».

Esta ejecución corresponde al comportamiento anterior, limitado al contexto
de la selección. No valida el recorrido actual de documento completo.

Se revisaron los primeros 6.203 caracteres —primera página— de un documento de
106.291 caracteres y 16 páginas. La búsqueda web estaba desactivada.

| Pasaje | Intervalo original | Bloque | Decisión observada |
| --- | --- | --- | --- |
| 1 | [0, 1600) | 1 | Elegido |
| 2 | [1400, 3000) | 1 | Elegido |
| 3 | [2800, 4400) | 2 | Elegido |
| 4 | [4200, 5800) | 2 | Elegido |
| 5 | [5600, 6203) | 3 | No elegido |

Resultado: cuatro extractos en tres llamadas locales, en 106,071 segundos.
Se comprobó que las cuatro citas coinciden exactamente con sus intervalos del
texto guardado. En esta configuración, Ollama ejecuta una llamada cada vez.
Las tarjetas presentan el primer carácter como 1; los intervalos de esta tabla
usan posiciones desde cero y excluyen el extremo final.

[Evidencia completa de la ejecución](../.validation/hutchinson-goodpoint-extracts.json).

## Garantías y límites actuales

Cada parte de una cita es literal respecto al texto extraído guardado. Esto puede conservar
guiones, saltos de línea y errores de extracción del PDF. No implica identidad
visual con la maquetación original.

La pertinencia la decide el modelo. No se garantiza exhaustividad ni se muestra
una confianza calibrada. Una cita literal tampoco demuestra que la afirmación
del autor sea cierta.

Los candidatos actuales son frases o unidades de texto sin puntuación final,
como títulos. El modelo recibe instrucciones para excluir contenido ajeno a la
pregunta, autores, avisos de copyright y bibliografía sin afirmaciones pertinentes.
La validación comprueba los límites detectados y la literalidad, pero no demuestra
que todas las frases elegidas sean útiles ni que la segmentación sea correcta.
Cuatro citas literales no equivalen a cuatro citas bien delimitadas.

La ejecución histórica de Hutchinson no revisó las 16 páginas. Documentos largos requieren
más bloques y pueden agotar el tiempo o la memoria disponibles. Una revisión
fallida, cancelada o agotada no se presenta como completada.

## Referencias en el código

- [Elección del recorrido](../server/agents/research.ts).
- [Contexto de la selección](../server/services/research-context.ts).
- [Orden de lectura y mapa al texto original](../server/services/document-reading.ts).
- [Validación de rangos y grupos](../server/services/document-selection.ts).
- [Segmentación y preparación de bloques](../server/services/document-sentences.ts).
- [Preparación, selección y recuperación literal](../server/services/document-search.ts).
- [Adaptador Ollama](../server/services/ollama.ts).
- [Validación y guardado en la API](../server/routes/research.ts).
- [Interpretación y deduplicación en la interfaz](../src/document-search-results.ts).
- [Presentación de las tarjetas](../src/AskAnything.tsx).

## Implementación del diagrama secuencial

Estado actual: selección de ideas completas, grupos progresivos y continuación
con checkpoints por bloque.

El recorrido documental transmite contenido desde Ollama (NDJSON) y Groq (SSE).
Un analizador incremental espera a tener un objeto con `startSentenceId` y
`endSentenceId` y todos sus metadatos completos y su separador, comprueba el orden
y la pertenencia al bloque y espera a tener el grupo declarado. Cada grupo se
confirma en PostgreSQL antes de quedar visible en el seguimiento. La validación del JSON completo sigue siendo
obligatoria para terminar correctamente el bloque.

La ampliación compatible de `GET /research/:id` y
`GET /conversations/:id/research` añade `progress.documentReview` cuando se trata
de una extracción. Contiene `key`, `passages`, `cacheHit` y `metrics`. Cada pasaje
incluye `id`, `passageId`, `startOffset`, `endOffset`, `excerpt` y `location`.
Se mantienen los campos públicos anteriores: `passageId` identifica la frase
inicial y los offsets delimitan el intervalo contenedor; cada parte conserva sus
propios límites literales. Los identificadores de los dos extremos
son parte del contrato interno con el modelo. Se añaden `parts`, `groupId`,
`groupIds`, `relation` y `role` a las tarjetas. `documentReview` añade `version`,
`request`, `blocks`, `pendingIdeas`, `pageCoverage` y, al continuar, `resumedFrom`.
`POST /research` acepta el campo opcional `resumeResearchId` y conserva su
respuesta anterior. No requiere tablas ni migraciones nuevas: se utiliza el JSON de `research_progress`.

Ask consulta el progreso cada 500 ms mientras hay trabajo pendiente y añade las
tarjetas confirmadas. La entrega ocurre durante la generación del bloque, no
solo después de su respuesta completa. La interfaz mantiene el orden de llegada,
los intervalos contenidos y los solapamientos; solo descarta duplicados exactos.
Al recargar, recupera los parciales del seguimiento persistido. Un error de red
al consultar el progreso conserva las tarjetas y permite reintentar la consulta.

Solo se reutilizan como caché investigaciones con estado `completed` del mismo
documento y la misma clave. Esta incluye el texto íntegro y sus páginas, pregunta, selección,
identidad del modelo, versiones del prompt y la segmentación, versión de ICU,
límite de frases por bloque y presupuesto de extracción. Los IDs y rangos
almacenados se comprueban contra los candidatos actuales y las citas se
reconstruyen desde el texto original. La conversación nueva conserva su propio
resultado. Una revisión parcial, cancelada o interrumpida nunca es una entrada
de caché.

Las métricas del servidor, en milisegundos, separan `queueMs`, `loadMs`,
`promptEvalMs` y `generationMs`; las tres últimas proceden de Ollama y permanecen
`null` cuando el proveedor no las facilita. `firstCardMs`, `cardIntervalsMs` y
`totalMs` registran la primera cita preparada para guardado, los intervalos entre
citas y la duración de la investigación. No son mediciones del pintado del
navegador: la consulta periódica y el renderizado añaden latencia. Con concurrencia,
las sumas de tiempos de llamadas pueden superar el tiempo de pared.

Los bloques contienen hasta 3.200 caracteres y 32 frases, con un límite de
resultados ajustado al número de frases enviadas para permitir seleccionarlas
todas si son pertinentes.
Se conserva el presupuesto de contexto, con división de bloques rechazados sin perder pasajes. Ollama utiliza
una inferencia a la vez; Groq conserva dos como máximo en su cola compartida.
No se aumenta el paralelismo local sin comparar tiempos, memoria y pertinencia
en el equipo. La comparación con el modelo real y el ajuste fino del tamaño de los
bloques siguen pendientes. La verificación de este cambio utiliza proveedores
simulados y no incluye inferencias reales ni llamadas de pago.

Comprobaciones reproducibles con datos sintéticos y proveedores simulados
(`verify-reader.mjs` se conserva como referencia anterior y no se ha repetido en
esta mejora de completitud):

```sh
npm --prefix server run check
NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/goodpoint_test npm --prefix server test -- research-api.test.ts document-ideas.test.ts document-search.test.ts research.test.ts ollama.test.ts providers.test.ts model-stream.test.ts research-progress.test.ts
node scripts/verify-extract-stream.mjs
node scripts/verify-reader.mjs
npm run build -- --outDir .validation/complete-ideas-build
```

La comprobación de interfaz requiere Chrome instalado. Las pruebas PostgreSQL
requieren una base local dedicada y crean esquemas aislados; no usan la base de
la aplicación ni servicios de pago.

### Verificación de la selección por frases y de ideas completas

Se ejecutaron el typecheck del servidor y las pruebas de selección, transmisión,
progreso, investigación y adaptadores con proveedores simulados. También las
pruebas de API contra PostgreSQL local dedicado, con esquemas aislados, y
`node scripts/verify-extract-stream.mjs` para comprobar la entrega de tarjetas,
el estado incompleto, la recarga, las partes localizables, los grupos comparativos,
la cobertura y la continuación con consentimiento. Los contratos HTTP se amplían
con los campos descritos; no se añaden migraciones o dependencias.

Los casos nuevos comprueban el ejemplo de *unsupervised learning*, ideas separadas,
rangos inválidos, Unicode, abreviaturas, saltos de línea, explicaciones entre
bloques, subdivisión, literalidad, guardado durante la generación y reconstrucción
de caché. Las nuevas pruebas cubren grupos atómicos, clasificaciones incompletas,
premisa y conclusión, continuidad entre páginas, notas separadas, reanudación tras
finalización fuera de orden, permisos y persistencia de checkpoints en PostgreSQL.
La verificación actual suma 182 pruebas aprobadas, typecheck del servidor, build
en `.validation/complete-ideas-build` y comprobación de navegador. El build no es
un typecheck del frontend.

Los ejemplos simulados verifican el mecanismo; queda pendiente comparar
pertinencia, contexto sobrante, cobertura y tiempos con el modelo real sobre las
mismas preguntas y documentos.
