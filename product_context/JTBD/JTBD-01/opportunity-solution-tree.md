# Opportunity Solution Tree — JTBD-01

## Resultado deseado

Reducir el tiempo necesario para recuperar un fragmento seleccionado que sea pertinente para la pregunta actual e identificar correctamente su fuente, también al retomar el trabajo entre sesiones.

**Métrica principal:** mediana del tiempo hasta recuperar un fragmento pertinente con su fuente correcta.

**Métricas de control:** intentos fallidos y atribuciones erróneas.

**Meta propuesta para el piloto:** reducir ese tiempo al menos un 30 % frente al método habitual, sin aumentar los intentos fallidos ni las atribuciones erróneas. La línea base está pendiente de medir.

## Árbol

```text
Recuperar evidencias pertinentes y su fuente con menos tiempo
│
├─ O1. Recuerdo la idea, pero no sus palabras ni el documento
│  ├─ S1.1 Buscar por significado [US-01.06]
│  ├─ S1.2 Recibir ayuda para reformular la búsqueda [US-01.11]
│  └─ S1.3 Explorar fragmentos por temas [US-01.12]
│
├─ O2. Recuerdo la aportación, pero no su fuente
│  ├─ S2.1 Ver la referencia junto a cada fragmento [US-01.13]
│  ├─ S2.2 Comparar aportaciones parecidas agrupadas por fuente [US-01.14]
│  └─ S2.3 Acotar por los datos de autor o documento que recuerdo [US-01.03, US-01.07]
│
└─ O3. Al volver, tengo que reconstruir la búsqueda
   ├─ S3.1 Guardar y volver a ejecutar búsquedas con sus filtros [US-01.10]
   ├─ S3.2 Retomar el historial de consultas y fragmentos revisados [US-01.15]
   └─ S3.3 Conservar una selección vinculada a la pregunta de trabajo [US-01.16]
```

Los tags indican cobertura en stories existentes. US-01.16 completa la cobertura parcial que ofrecía US-01.09 para S3.3.

## O1 — Recuerdo la idea, pero no sus palabras ni el documento

**Problema:** recordar el significado de una aportación no permite localizarla si la consulta no coincide con las palabras del pasaje.

**Fuente:** [PS-01.01](PS-01.01.md).

| Solución                                     | Hipótesis                                                                                            | Experimento                                                                                                                                                    |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S1.1 — Buscar por significado**            | Una descripción de la idea permite recuperar subrayados pertinentes aunque no comparta sus palabras. | Comparar búsquedas expresadas con palabras distintas al original con el método habitual. Medir recuperación correcta, tiempo e irrelevancia de los resultados. |
| **S1.2 — Ayuda para reformular la búsqueda** | Sugerir expresiones alternativas ayuda a superar consultas sin resultados útiles.                    | Probar una búsqueda textual con y sin sugerencias ante tareas equivalentes. Medir recuperación correcta, tiempo y número de reformulaciones.                   |
| **S1.3 — Exploración por temas**             | Reconocer un tema permite llegar al fragmento cuando cuesta formular una consulta.                   | Probar un prototipo de navegación temática con fragmentos reales. Medir si se localiza el pasaje, el tiempo y los recorridos sin salida.                       |

## O2 — Recuerdo la aportación, pero no su fuente

**Problema:** aportaciones parecidas pueden confundirse porque el recuerdo de su contenido no conserva con precisión su procedencia.

**Fuente:** [PS-01.02](PS-01.02.md).

| Solución | Hipótesis | Experimento |
| --- | --- | --- |
| **S2.1 — Referencia junto al fragmento** | Mostrar autor, título y año facilita reconocer la procedencia sin abrir sucesivos PDFs. | Comparar resultados con identificación mínima frente a referencias visibles. Medir atribuciones correctas, tiempo y aperturas de documentos. |
| **S2.2 — Comparación agrupada por fuente** | Ver juntas aportaciones similares de fuentes distintas ayuda a reconocer cuál se estaba buscando. | Presentar pasajes parecidos en una lista y en una vista comparativa por fuente. Medir elecciones correctas y confusiones. |
| **S2.3 — Filtros por autor y documento** | Un recuerdo parcial de la fuente permite reducir el conjunto hasta reconocerla. | Proponer tareas donde se recuerde el autor o parte del título y comparar con una búsqueda sin filtros. Medir recuperación correcta y tiempo. |

## O3 — Al volver, tengo que reconstruir la búsqueda

**Problema:** recordar la pregunta investigada no basta para reproducir las consultas y delimitaciones que permitieron encontrar aportaciones útiles.

**Fuente:** [PS-01.03](PS-01.03.md).

| Solución | Hipótesis | Experimento |
| --- | --- | --- |
| **S3.1 — Búsquedas guardadas con filtros** | Volver a ejecutar una consulta evita reconstruir sus términos y ámbito. | Realizar dos sesiones separadas entre 48 y 72 horas, con y sin búsquedas guardadas. Medir tiempo de recuperación y pertinencia actual de los resultados. |
| **S3.2 — Historial de consultas y fragmentos revisados** | Reconocer el recorrido anterior permite retomarlo aunque no se haya guardado deliberadamente. | Comparar el retorno a una pregunta con y sin historial. Medir tiempo, repeticiones y confusiones entre consultas. |
| **S3.3 — Selección vinculada a una pregunta** | Conservar fragmentos con una breve nota de por qué eran útiles evita buscarlos de nuevo. | Recuperar una selección en una segunda sesión y compararla con repetir la búsqueda. Medir tiempo, esfuerzo de mantenimiento y capacidad de descartar fragmentos que ya no sean pertinentes. |

## POC recomendada — S1.1: buscar por significado

**Motivo:** aborda la dificultad de recuperar una idea sin recordar su formulación y permite reconocer la fuente del fragmento encontrado.

**Valoración provisional de la POC:** viabilidad del experimento 4/5; impacto esperado 5/5; encaje de mercado pendiente de validar.

### Experimento de la POC

**Hipótesis:** si una persona puede describir con sus palabras la aportación que recuerda, recuperará un fragmento pertinente con su fuente correcta en menos tiempo que con su método habitual.

- **Tipo:** prototipo con asistencia manual para devolver fragmentos reales de la biblioteca del participante. Presentar pasajes seleccionados durante la lectura con su referencia.
- **Participantes:** 8 investigadores que trabajen con bibliografía extensa, PDFs subrayados y reutilización de lecturas entre sesiones.
- **Tareas:** recuperar aportaciones recordadas por su significado, sin disponer de la cita literal. Preparar conjuntos distintos de dificultad comparable para cada método y alternar el orden entre participantes para reducir el efecto de aprendizaje.
- **Duración propuesta:** una semana de preparación y una semana para sesiones y análisis.
- **Medición:** tiempo hasta la recuperación correcta, intentos fallidos y errores de atribución. Confirmar con el participante la pertinencia para su pregunta y contrastar la referencia con el PDF original.
- **Criterio para continuar:** reducción de al menos un 30 % en la mediana del tiempo, sin empeorar la recuperación correcta ni la atribución.
- **Decisión:** si alcanza el criterio, probar un buscador funcional sobre esos materiales; si no, revisar los fallos y contrastar S1.2.
