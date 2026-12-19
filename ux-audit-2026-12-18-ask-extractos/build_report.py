import json
from pathlib import Path

root = Path(__file__).parent
findings = [
 dict(id='F-01',sev=3,title='No hay una entrada visible a Ask al abrir el lector',check='CTA-AMBIGUITY',heuristics='Nielsen #6; Norman: Discoverability; Fogg: Prompt',screen='01-inicio.png',box=[.25,.59,.42,.18],evidence='En la vista inicial no aparece ningún campo ni botón con el nombre Ask o Preguntar. En 02-ask.png aparece «Ask something» sobre una selección de texto.',impact='Inés debe descubrir una acción previa que no se explica para empezar a recuperar una idea que recuerda. La evidencia solo demuestra esta entrada por selección; no excluye otros accesos no observados.',recommendation='Mostrar «Buscar extractos en este documento» de forma persistente, sin exigir seleccionar texto. Mantener la selección como contexto opcional.',effort='M'),
 dict(id='F-02',sev=3,title='La conversación y los permisos quedan recortados',check='FORM-FRICTION',heuristics='Nielsen #1 y #9; B&S: Guidance/Legibility; Shneiderman #3',screen='04-busqueda.png',box=[.695,.232,.292,.034],evidence='Sobre la primera tarjeta hay una franja mínima: se ve el inicio del permiso de envío y la siguiente línea queda cortada. En 05-conversacion.png la misma franja muestra solo el permiso de Firecrawl; en 06-resultados.png, solo «Conversación».',impact='La decisión de consentimiento, la pregunta y los mensajes compiten por un espacio que no permite leerlos juntos. La persona puede no encontrar qué debe hacer para continuar ni confirmar qué se ha buscado.',recommendation='Reservar altura suficiente para pregunta, estado y consentimiento; situar el permiso junto a Ask antes del primer envío. Separar el historial plegable del estado de la consulta actual.',effort='M'),
 dict(id='F-03',sev=3,title='El total no distingue los resultados de la consulta actual',check='RECALL-TAX',heuristics='Nielsen #1 y #6; G-P #2; Miller’s Law',screen='06-resultados.png',box=[.694,.18,.291,.36],evidence='03-permiso.png muestra la consulta «Busca extractos sobre memoria en este documento» y 6 resultados previos. Tras el envío, 06-resultados.png muestra 11 resultados y conserva primero el pasaje sobre Deepseek/GPT-4/Claude/Gemini. No hay agrupación por pregunta ni etiqueta de consulta activa visible.',impact='Inés no puede atribuir con claridad cada conjunto de pasajes a su búsqueda de memoria. El total acumulado puede interpretarse como respuesta a la última pregunta.',recommendation='Presentar primero los resultados de la última pregunta con su texto y contador; agrupar los anteriores por consulta o añadir un selector «Última búsqueda / Toda la conversación».',effort='M'),
 dict(id='F-04',sev=2,title='Abrir el pasaje en su origen no tiene una acción explícita',check='FAKE-AFFORDANCE',heuristics='Norman: Signifiers; Nielsen #6; Content #3',screen='06-resultados.png',box=[.704,.339,.264,.198],evidence='El extracto aparece como texto de lectura. Las acciones visibles son «Añadir a pregunta» y una estrella; no aparece «Ver en el documento». En 08-origen.png, tras abrirlo, el pasaje sí queda subrayado en la tarjeta y marcado en el lector.',impact='Se puede pasar por alto el camino para verificar una cita, una tarea central de la proto-persona. No se afirma que la tarjeta sea inoperante: el salto al origen se comprobó.',recommendation='Añadir «Ver en el documento» como enlace visible junto a la ubicación y conservar el foco visual del pasaje.',effort='S'),
 dict(id='F-05',sev=2,title='La ubicación prioriza offsets técnicos sobre la fuente',check='JARGON-LEAK',heuristics='Nielsen #2; B&S: Significance of codes; Content #1',screen='07-extractos.png',box=[.702,.628,.267,.029],evidence='El pie del extracto muestra «Página 1, párrafo 16 · caracteres 6015–6530»; la tarjeta no repite el título ni el autor de la fuente. El documento activo sí se identifica en la cabecera general.',impact='Los números de caracteres añaden carga al escanear y la procedencia depende de recordar el documento abierto. En esta prueba de un solo documento es una fricción menor, no una atribución errónea demostrada.',recommendation='Mostrar título abreviado, autor y página/sección. Reservar offsets de caracteres para un detalle técnico secundario.',effort='S'),
 dict(id='F-06',sev=2,title='Un encabezado aislado se presenta como extracto',check='OVERLOAD',heuristics='Nielsen #8; G-P #8; Content #4',screen='08-origen.png',box=[.703,.305,.269,.063],evidence='La tarjeta «Memory, context, and continuity» contiene únicamente ese encabezado y la ubicación del párrafo 10, con el mismo tratamiento que los pasajes con contenido.',impact='Obliga a abrir un resultado para obtener evidencia sustantiva y resta capacidad de comparación en la lista estrecha.',recommendation='Usar el encabezado como contexto de sección del párrafo siguiente, o identificarlo como «Sección» en lugar de contarlo como extracto.',effort='M'),
 dict(id='F-07',sev=2,title='Ask no explica en español qué se puede buscar',check='CTA-AMBIGUITY',heuristics='Nielsen #2 y #10; Content #2 y #10',screen='02-ask.png',box=[.292,.605,.331,.049],evidence='El campo dice «Ask something», mientras las acciones de la interfaz dicen «Añadir subrayado», «Añadir a pregunta» y «Editar nota y color». No hay un ejemplo visible de búsqueda de extractos.',impact='El campo no enseña a formular una pregunta de recuperación ni aclara si busca en el documento, en subrayados o en la web.',recommendation='Usar «Busca extractos en este documento…» y ofrecer un ejemplo breve: «¿Dónde se habla de memoria?». Indicar el alcance junto al campo.',effort='S'),
]
(root/'findings.json').write_text(json.dumps(findings,ensure_ascii=False,indent=2))
screens = ['01-inicio.png','02-ask.png','03-permiso.png','04-busqueda.png','05-conversacion.png','06-resultados.png','07-extractos.png','08-origen.png']
spec=[]
for name in screens:
    marks=[dict(id=f['id'],sev=f['sev'],**dict(zip(['x','y','w','h'],f['box']))) for f in findings if f['screen']==name]
    if name=='03-permiso.png': marks=[dict(id='F-03',sev=3,x=.292,y=.603,w=.33,h=.05)]
    if name=='05-conversacion.png': marks=[dict(id='F-02',sev=3,x=.697,y=.229,w=.287,h=.037)]
    if name=='08-origen.png': marks.append(dict(id='P-01',sev=0,x=.255,y=.535,w=.402,h=.13))
    spec.append(dict(image=str(root/'assets'/name),out=str(root/'assets'/name.replace('.png','-annotated.png')),marks=marks))
(root/'annotations.json').write_text(json.dumps(spec,indent=2))

report='''---
type: ux-audit
date: 2026-12-18
product: Goodpoint
journey: De Ask a los extractos
platform: desktop-web
screens: 8
findings-critical: 0
findings-major: 3
findings-minor: 4
findings-cosmetic: 0
---

# Auditoría UX · Goodpoint: de Ask a los extractos

## Resumen ejecutivo
La búsqueda devuelve pasajes y permite revisarlos en el documento, pero cuesta descubrir cómo iniciar la consulta y leer las condiciones necesarias para enviarla. El área de conversación queda reducida a una franja que recorta mensajes y permisos, mientras los resultados ocupan casi todo el panel. Tras consultar memoria, el contador pasa de 6 a 11 y mantiene resultados anteriores sin una agrupación visible por pregunta. Las prioridades son hacer persistente la entrada a Ask, dar espacio a pregunta/estado/consentimiento y separar los resultados de la consulta actual del historial. Se registran 3 problemas mayores y 4 menores; no se ha demostrado ningún bloqueo crítico.

## Alcance y método
- **Objetivo:** formular una búsqueda en Ask, obtener extractos pertinentes y reconocer su procedencia para continuar investigando.
- **Perfil:** Inés, investigadora que reutiliza lecturas y retoma preguntas entre sesiones. Es una proto-persona hipotética, no investigación validada. Se considera uso recurrente con necesidad de descubrimiento inicial.
- **Contexto consultado:** `product_context/Proto-personas/PP-01-Ines-Investigadora.md`, `product_context/JTBD/JTBD-01/01_JTBD.md` y `workflow-extraccion.md`.
- **Plataforma:** web de escritorio en Chrome, localhost:5181. Capturas nativas de 1246 × 1055, zoom preexistente del navegador al 90 %, sin modificarlo. No se extrapola a móvil.
- **Profundidad solicitada:** navegación, claridad y acciones. Marcos principales: Nielsen, Norman, Bastien & Scapin, Content y Fogg; leyes cognitivas y Gestalt como apoyo. WCAG solo en lo visible, sin escaneo de código ni declaración de conformidad.
- **Recorrido observado:** lector → selección de texto que revela Ask → pregunta sobre memoria → envío sin permiso → permiso de contexto activado → reenvío → extractos → comprobación de un pasaje en origen.
- **Consulta:** «Busca extractos sobre memoria en este documento». Documento de ejemplo: *Who am AI?*, Ghosh & Ghosh. Ya existía una conversación con resultados. Se añadió una consulta a esa conversación, sin activar búsquedas web. Los permisos se solicitaron en la interfaz; no se inspeccionaron secretos.
- **Evidencia:** los hallazgos se anclan en capturas. Se navegó para obtener los estados; la estructura accesible ayudó a operar controles, pero no se usa como sustituto de evidencia visual ni como auditoría de accesibilidad.
- **No evaluable con estas capturas:** orden de foco, navegación completa por teclado, lectores de pantalla/semántica, animaciones, latencia, reflujo/zoom, persistencia entre sesiones, precisión global de recuperación y variantes de error/vacío no capturadas.

| Paso | Archivo | Estado |
|---|---|---|
| 1 | 01-inicio.png | Lector sin entrada visible a Ask; capturado tras recarga para reproducir el inicio |
| 2 | 02-ask.png | Ask aparece sobre la selección |
| 3 | 03-permiso.png | Consulta escrita, resultados previos, controles recortados tras primer intento |
| 4 | 04-busqueda.png | Resultado posterior al reenvío; permiso parcialmente visible |
| 5 | 05-conversacion.png | Desplazamiento dentro de la franja: permiso web |
| 6 | 06-resultados.png | 11 resultados, conversación recortada y primera tarjeta anterior |
| 7 | 07-extractos.png | Parte inferior de la lista y metadatos de ubicación |
| 8 | 08-origen.png | Pasaje abierto en contexto y encabezado como resultado |

## Vista general de hallazgos
| ID | Sev. | Captura | Check | Hallazgo | Heurísticas |
|---|---|---|---|---|---|
'''
for f in findings:
 report+=f"| {f['id']} | {f['sev']} | {f['screen']} | {f['check']} | {f['title']} | {f['heuristics']} |\n"
report+='\n## Hallazgos por pantalla, ordenados por severidad\n'
for f in findings:
 report+=f"\n### [S{f['sev']}] {f['id']} · {f['title']}\n\n![{f['id']}](assets/{f['screen'].replace('.png','-annotated.png')})\n\n- **Check:** {f['check']} · **Heurísticas:** {f['heuristics']}\n- **Evidencia:** {f['evidence']}\n- **Impacto:** {f['impact']}\n- **Recomendación:** {f['recommendation']}\n- **Esfuerzo estimado:** {f['effort']}.\n"
report+='''
## Análisis del recorrido
**Orientación y memoria.** Las vistas de subrayados y conversación comparten ubicación e iconos estables, pero faltan etiquetas persistentes para diferenciarlas. No se abre otro hallazgo por ello: refuerza F-01 y F-02. El documento activo permanece en cabecera, pero la última pregunta no queda visible junto al total; F-03 concentra la carga de recordar qué se preguntó. No se ha observado deriva suficiente para asignar PATTERN-DRIFT.

**Fogg B = MAP.** La motivación procede de recuperar una aportación para seguir escribiendo. El prompt inicial es débil (F-01); la capacidad se reduce por esfuerzo mental al localizar permisos y atribuir resultados (F-02/F-03). Los extractos y el salto al origen sostienen el valor del resultado. Recomendación: reunir campo, alcance, consentimiento y estado actual en un mismo lugar reconocible.

**Peak-End.** El punto de mayor fricción es el envío con el área de conversación recortada. El final aporta evidencia revisable en origen, aunque el total acumulado no cierra de forma clara la pregunta actual. No se cuantifica abandono ni tiempo: no hubo prueba con participantes.

**Estados no cubiertos.** No se capturaron un estado de búsqueda sin resultados, fallo de proveedor o cancelación. Se anotan como cobertura pendiente (STATE-GAP), sin asignar severidad a conductas que no se observaron. La instantánea 04 no prueba el estado de carga ni su duración.

## Lo que funciona y conviene conservar
- **P-01 · Verificación en contexto:** 08-origen.png muestra el pasaje marcado en el lector con la lista de extractos a su lado. Nielsen #6; Norman: Feedback.
- **P-02 · Ubicación explícita:** las tarjetas ofrecen página y párrafo; hacen posible volver a una evidencia concreta. Nielsen #1; Tog: Anticipation. Simplificar los offsets según F-05 sin perder trazabilidad.
- **P-03 · Separación visual de subrayados:** 01-inicio.png distingue las tarjetas por regiones y muestra favoritos con estrellas; el contenido textual permanece legible. Gestalt: Common region; G-P #9. No se atribuye un significado a los colores que no tenga leyenda.

## Recomendaciones priorizadas
1. **Prioridad alta · M:** F-01, F-02 y F-03: entrada persistente a Ask; estado y consentimiento legibles; resultados separados por pregunta.
2. **Cambios pequeños · S:** F-04, F-05 y F-07: enlace «Ver en el documento», metadatos orientados a fuente y texto español con ejemplo de búsqueda.
3. **Planificado · M:** F-06: distinguir encabezados de extractos con evidencia. Validar pertinencia con consultas reales antes de fijar umbrales de recuperación.

Las estimaciones S/M son relativas, no compromisos de desarrollo. No hay hallazgos S3/S4 de esfuerzo S demostrados en esta revisión.

## Cobertura de marcos
| Marco | Aplicación |
|---|---|
| Nielsen | F-01 a F-07; P-01/P-02 |
| Shneiderman | F-02, feedback visible |
| Gerhardt-Powals | F-03/F-06; P-03 |
| Bastien & Scapin | F-02/F-05 |
| Leyes de comportamiento | Miller en F-03; Peak-End en recorrido. Hick y Fitts sin hallazgos sólidos en este alcance |
| Fogg | Prompt/capacidad/motivación en recorrido; F-01 |
| Cialdini | Fuera del foco: no es una conversión comercial; sin hallazgos forzados de persuasión |
| Gestalt | P-03 y regiones estables de documento/panel |
| Norman | F-01/F-04; P-01 |
| Tognazzini | P-02; visibilidad contextual considerada en F-01/F-03 |
| WCAG 2.1, subconjunto visual | Etiquetas y legibilidad consideradas. Sin mediciones de contraste ni conformidad declarada; foco/teclado/semántica pendientes |
| Content | F-04 a F-07 |

## Fuentes
- Nielsen: https://www.nngroup.com/articles/ten-usability-heuristics/
- Shneiderman: https://www.cs.umd.edu/users/ben/goldenrules.html
- Gerhardt-Powals, *Cognitive engineering principles for enhancing human-computer performance*, International Journal of Human–Computer Interaction (1996).
- Bastien & Scapin, *Ergonomic Criteria for the Evaluation of Human-Computer Interfaces*, INRIA RT-0156 (1993).
- Leyes UX: https://lawsofux.com/
- Fogg: https://behaviormodel.org/
- Norman: https://jnd.org/
- Tognazzini: https://asktog.com/atc/principles-of-interaction-design/
- WCAG 2.1: https://www.w3.org/WAI/WCAG21/quickref/
- Content design: https://contentdesign.london/ · Numeración Content #N según la skill ux-audit.

## Evidencias complementarias
![Consulta escrita](assets/03-permiso-annotated.png)
![Permiso web en franja](assets/05-conversacion-annotated.png)

Informe heurístico, no prueba de usabilidad. La prioridad deberá contrastarse con participantes representativos y con el tamaño de ventana habitual de uso.
'''
(root/'report.md').write_text(report)
