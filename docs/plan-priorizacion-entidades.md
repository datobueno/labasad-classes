# Plan de implementación: priorización de entidades

Fecha: 21 de diciembre de 2026. Estado: implementado y validado con fixtures
sintéticos, API PostgreSQL dedicada y pruebas de navegador. La especificación
que sigue conserva el alcance del plan original. El usuario aprobó expresamente
la ampliación compatible `group` y `groupTotals` antes de editar el contrato.

## Objetivo y referencia visual

Mostrar primero las entidades recurrentes en el cuerpo del documento y conservar
las menciones aisladas y bibliográficas en un segundo grupo accesible.
La prioridad expresa presencia textual, no importancia científica ni relevancia
para una pregunta de investigación.

Referencia visual del usuario: [Figma, nodo 290:2908](https://www.figma.com/design/xgdoawdQu07mexynnbYhVa/6_formalizacion_flujos_y_skills?node-id=290-2908).
El nodo se ha revisado mediante captura en esta tarea.

Se mantienen la pestaña de entidades, el total y las dos tablas del diseño:
«Entidades prioritarias» y «Entidades secundarias», cada una con su contador.
Los números del ejemplo (6 prioritarias y 17 secundarias) no son cupos ni umbrales.
El nombre y la columna de menciones siguen la referencia. La columna con el icono
de conexiones no se calcula en este alcance: no mostrar cifras inventadas.
Los conceptos del ejemplo visual tampoco amplían la extracción actual de
personas, organizaciones y lugares.

## Reglas de clasificación

Para cada entidad ya detectada, obtener:

- Menciones en el cuerpo del documento.
- Menciones en una sección bibliográfica identificada con seguridad.
- Número de bloques distintos del cuerpo en los que aparece.
- Posición de su primera mención en el cuerpo y en el documento completo.

| Grupo visible | Condición |
| --- | --- |
| Entidades prioritarias | Dos o más menciones en el cuerpo. |
| Entidades secundarias | Una mención en el cuerpo, o ninguna en el cuerpo y una o más en bibliografía. |

Una entidad pertenece a un único grupo. Las menciones bibliográficas no permiten
alcanzar el umbral de prioridad: una mención en el cuerpo más diez en bibliografía
sigue siendo una entidad secundaria. No se eliminan entidades ni menciones.
Si no hay prioritarias, mostrar su estado vacío sin promover entidades para llenar
la tabla. Los contadores representan entidades agrupadas, no apariciones.

## Identificación de bibliografía

Usar el texto canónico guardado, sin reextraer el documento ni modificar offsets.
Buscar encabezados de sección como «Referencias», «Referencias bibliográficas»,
«Bibliografía» o «References», admitiendo numeración de sección y variaciones
de mayúsculas y espacios únicamente en una copia de análisis.

No basta con encontrar la palabra: validar que sea un encabezado independiente,
descartar entradas del índice y exigir evidencia de una sección de referencias
posterior. Si existe una sección posterior de otro tipo, como un apéndice,
cerrar el intervalo bibliográfico allí; no considerar bibliografía todo lo que
siga al encabezado automáticamente.

Conservar los intervalos en coordenadas del texto original. Una mención cuenta
como bibliográfica solo si está completamente dentro de un intervalo confirmado.
Ante detección ambigua, no descontarla del cuerpo. Si no se identifica bibliografía,
todo el texto participa en el cálculo del cuerpo. Este comportamiento puede elevar
referencias no reconocidas; debe constar como limitación.

La heurística concreta de confirmación de secciones debe quedar fijada mediante
fixtures sintéticos antes de integrar la ordenación, sin depender de un LLM.

## Distribución y orden determinista

Propuesta inicial de bloques: 2.000 unidades UTF-16 de texto del cuerpo por bloque,
consecutivos y sin solapamiento. Excluir los intervalos bibliográficos del cómputo
de longitud mediante un mapa derivado; conservar intactas las posiciones originales.
Asignar cada mención al bloque que contiene su inicio. Un bloque cuenta una sola
vez por entidad, aunque contenga muchas menciones. Estos bloques de ordenación son
independientes de los bloques solapados usados por el extractor NER.

Orden de las prioritarias:

1. Número de bloques con presencia, de mayor a menor.
2. Número de menciones en el cuerpo, de mayor a menor.
3. Primera aparición en el cuerpo, de menor a mayor.
4. ID de entidad como desempate estable.

Orden de las secundarias:

1. Entidades con una mención en el cuerpo, por primera aparición en el cuerpo.
2. Entidades solo bibliográficas, por primera aparición en el documento.
3. ID de entidad como desempate estable.

Ejemplo: cinco menciones repartidas en cuatro bloques se sitúan por delante de
diez menciones concentradas en uno. Dos menciones en un mismo bloque bastan para
ser prioritaria, pero no aportan distribución adicional. El tamaño de bloque es
un parámetro inicial de implementación que deberá validarse con fixtures;
no es una medida semántica de secciones.

La columna «Menciones» mantiene el total actual del documento, incluida la
bibliografía, para coincidir con el contador y la navegación de apariciones.
Por tanto, el orden puede diferir del orden descendente de esa columna.
Explicar brevemente el criterio junto a los grupos: «Repetidas en el texto
principal» y «Mención única en el texto o solo en bibliografía».

## Integración

1. Crear una función pura de análisis y clasificación en `server/services/`, con
   texto canónico y menciones de una misma ejecución publicada como entradas.
   No requiere volver a ejecutar spaCy, resolver alias ni alterar identidades.
2. Integrar la ordenación en `server/routes/entities.ts` sobre el conjunto completo
   del documento, antes de paginar. Nunca ordenar únicamente los 50 resultados
   cargados por el cliente. Evitar consultar todas las menciones desde el navegador.
3. Concretar y solicitar aprobación del contrato API antes de cambiarlo, según
   `AGENTS.md`: el cliente necesita conocer el grupo de cada entidad y los totales
   de ambos grupos. Preferir una ampliación compatible, conservando los campos
   actuales, `runId`, `total`, `mentionCount` y la navegación de menciones.
   La ampliación fue aprobada expresamente por el usuario durante la implementación.
4. Adaptar `src/entities.ts`, `src/RemoteEntitiesPanel.tsx` y `src/EntitiesPanel.tsx`
   al contrato aprobado y a las dos tablas. Usar los componentes existentes y
   ajustar `src/reader.css` solo en lo necesario para seguir Figma.
5. Obtener los contadores de ambos grupos del resultado completo, no de las filas
   cargadas. Mantener el acceso a todas las entidades mediante paginación y evitar
   presentar un grupo sin cargar como vacío. Con orden global por grupo, las
   prioritarias preceden a las secundarias también entre páginas de resultados.
6. Preservar selección, navegación cronológica de todas las apariciones, resaltado
   temporal, cancelación y descarte de respuestas de otro documento o ejecución.
   La prioridad ordena entidades; no reordena las menciones al navegar.

No se necesitan nuevas dependencias, migraciones ni cambios en el texto guardado
para esta propuesta. No se usan destacados, marcas manuales, preguntas,
comparaciones entre documentos, categorías NER ni relaciones como señales.

## Criterios de aceptación

- Una entidad con dos menciones en el cuerpo aparece en prioritarias.
- Una entidad con una sola mención en el cuerpo aparece en secundarias, aunque
  tenga muchas menciones en bibliografía.
- Una entidad solo bibliográfica aparece al final de las secundarias, aunque sea
  más frecuente que otras entidades.
- La distribución por bloques precede a la frecuencia dentro de prioritarias.
- Documentos cortos con un único bloque, sin bibliografía, sin entidades o sin
  entidades prioritarias producen resultados coherentes.
- Índices, menciones de la palabra «referencias», apéndices posteriores y
  encabezados ambiguos no generan exclusiones bibliográficas injustificadas.
- Menciones en límites de bloques y caracteres fuera del plano básico conservan
  offsets UTF-16 válidos. Menciones bibliográficas no añaden bloques de presencia.
- Empates producen siempre el mismo orden. Las páginas concatenadas equivalen al
  resultado completo, sin duplicados ni omisiones, incluso con más de 50 entidades.
- Los totales de ambos grupos suman el total global. El contador de menciones
  coincide con las apariciones navegables, incluidas las bibliográficas.
- Clic, teclado, anterior/siguiente y cambio de documento conservan el
  comportamiento existente. Revisar visualmente las dos tablas frente a Figma.

Ejecutar pruebas unitarias de clasificación, pruebas de API con PostgreSQL dedicado
y fixtures sintéticos, typecheck del backend y una comprobación de interacción
del panel. Usar los comandos y requisitos del repositorio; no usar datos reales
como fixtures ni escribir en `dist/`.

## Validación de esta implementación

- `npm --prefix server run check`: correcto.
- Vitest: pruebas de clasificación, núcleo NER y API con PostgreSQL dedicado en
  `127.0.0.1:55439/goodpoint_test`, con esquemas aislados. Incluye 123 entidades
  repartidas en tres páginas y navegación bibliográfica.
- `node scripts/verify-entities.mjs`: correcto; teclado, navegación y limpieza
  del resaltado en el lector HTML con el ejemplo explícito existente.
- `node scripts/verify-entities-priority.mjs`: correcto; dos tablas, contadores
  globales, 123 entidades, carga incremental, teclado, cambio de documento,
  descarte de menciones pendientes y anchuras de 320, 390 y 420 píxeles.
- `./node_modules/.bin/vite build --outDir .validation/entities-priority-build --emptyOutDir false`:
  correcto. Salida de validación dentro del repositorio, sin escribir `dist/`.
- Revisión visual de `.validation/entities-priority-panel.png` frente al nodo de
  Figma. Se conservan tipografía del proyecto, tablas compactas y esquinas
  redondeadas; se añaden las explicaciones requeridas por sus anotaciones y se
  omite la columna de conexiones, fuera de alcance.

Estas comprobaciones no ejecutan spaCy real ni una nueva prueba del PDF Zotero.
La detección bibliográfica es conservadora: formatos o encabezados no reconocidos
pueden seguir contando como cuerpo. Los detalles de la heurística y el contrato
están en `docs/como-se-procesan-las-entidades.md`.
