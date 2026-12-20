# Agentes de GoodPointV2

Configuración local en `config.toml`; instrucciones de cada rol en `roles/*.toml`.
Los perfiles heredan el modelo, razonamiento y permisos del agente principal.
No modifican la configuración global de Codex.

| Rol | Uso |
| --- | --- |
| `coordinator` | Alcance, reparto de archivos, contratos compartidos e integración. Normalmente lo desempeña el agente principal. |
| `frontend` | React/TSX, CSS, biblioteca, Ask y conversación. |
| `pdf` | Iframe Zotero, selección, offsets y anotaciones PDF. |
| `backend` | Express, PostgreSQL/Drizzle, investigación y persistencia. |
| `qa` | Revisión independiente y comprobaciones; edita pruebas solo con asignación expresa. |
| `designer` | Revisión UX/Figma sin editar archivos ni diseños externos. |

Máximo de tres agentes delegados simultáneos, además del principal; sin delegación
recursiva. El coordinador asigna archivos exclusivos y reserva los cambios de
`src/main.tsx`, `src/api.ts`, esquemas y protocolo para integración acordada.

Ejemplos de instrucciones:

- «Usa frontend para mejorar el estado vacío de Ask y qa para verificarlo».
- «Reparte esta tarea entre pdf y backend; coordina tú el contrato y la integración».
- «Pide a designer una revisión de esta pantalla sin modificar archivos».

Los roles se cargan al iniciar una sesión que lea la configuración del proyecto.
Si una sesión ya abierta no los muestra, inicia otra desde este repositorio.
La configuración local requiere que el proyecto sea de confianza en Codex.
La creación de estos perfiles no lanza trabajos de implementación.

Formato: [referencia oficial de configuración de Codex](https://developers.openai.com/codex/config-reference/).

## Dónde mantener cada instrucción

| Fuente | Contenido |
| --- | --- |
| `../AGENTS.md` | Reglas comunes, comandos básicos, seguridad e invariantes compartidas. |
| `../README.md` y `../docs/` | Stack con versiones, preparación, contratos y procedimientos técnicos. |
| `roles/*.toml` | Misión, área habitual, criterios técnicos y entregable de cada especialista. |
| `config.toml` | Registro de roles y límites de concurrencia/profundidad. |
| Encargo de la tarea | Archivos exclusivos, objetivo, dependencias y criterios de aceptación concretos. |

Las reglas que protegen contratos, datos y trabajo ajeno son comunes, aunque su
implementación la realice un especialista. Evitar duplicar en `AGENTS.md` versiones,
listas completas de campos o estados temporales de implementación.
El perfil `coordinator` sirve como guía del principal; si se invoca como subagente,
solo realiza el trabajo asignado y no puede orquestar una segunda capa de agentes.
Las restricciones de edición de `designer` y `qa` son instrucciones de trabajo,
no sandboxes independientes ni límites de acceso técnicos.
