# De Ask a los extractos

Abre la vista previa de este Markdown en un visor compatible con Mermaid para visualizar el diagrama.

El flujo combina coincidencias por términos con selección temática de GPT OSS.

```mermaid
flowchart TD
    A["Usuario escribe en Ask y envía"] --> B["Frontend comprueba conexión,<br/>documento y permiso para enviar contexto"]
    B --> C["POST /api/research<br/>Pregunta, documento, selección y permisos"]
    C --> D["Backend valida los datos,<br/>prepara contexto y guarda la pregunta"]
    D --> E{"¿Detecta una petición<br/>de localizar extractos?"}

    E -- No --> F["Flujo general de investigación"]
    E -- Sí --> G{"¿Modo live y documento<br/>con texto extraído?"}
    G -- No --> H["Mostrar aviso sin extractos"]
    G -- Sí --> I["GPT OSS · llamada 1<br/>Genera términos, sinónimos y traducciones<br/>Prompt: document-query.md"]

    I --> J["Código combina los términos generados<br/>con los pedidos y añade variantes"]
    J --> K{"¿Hay términos útiles?"}
    K -- No --> H
    K -- Sí --> L["Buscar coincidencias en todo el texto<br/>y conservar sus fragmentos literales"]
    L --> M{"¿Cabe todo el texto<br/>en el presupuesto de contexto?"}

    M -- Sí --> N["Preparar todos los pasajes<br/>para revisión temática"]
    M -- No --> O["Priorizar pasajes con coincidencias<br/>hasta completar el presupuesto"]
    N --> P{"¿Hay pasajes y presupuesto<br/>suficiente para revisarlos?"}
    O --> P
    P -- "Sin pasajes" --> H
    P -- "Presupuesto insuficiente" --> S["Registrar fallo y mostrar error"]
    P -- Sí --> Q["GPT OSS · llamada 2<br/>Pregunta + selección + pasajes<br/>Prompt: document-extraction.md"]

    Q --> R["Devuelve JSON con hasta 8 citas<br/>passageId + quote"]
    R --> T{"¿Formato válido y cada cita<br/>coincide exactamente con su pasaje?"}
    T -- No --> S
    T -- Sí --> U["Código calcula página si está disponible,<br/>párrafo y posición de cada cita"]

    U --> V["Combinar coincidencias por términos<br/>con citas temáticas que no se solapan"]
    V --> W["Eliminar duplicados y ordenar<br/>según su posición en el documento"]
    W --> X["Guardar respuesta en el historial<br/>y devolverla al frontend"]
    X --> Y{"¿Hay extractos?"}
    Y -- No --> H
    Y -- Sí --> Z["Frontend interpreta los extractos<br/>y elimina fragmentos ya contenidos en otros"]
    Z --> AA["Mostrar resumen y tarjetas<br/>con cita, ubicación y acción para localizar"]
```

## Cómo interpretar el flujo

- El permiso para enviar contexto a GroqCloud es obligatorio en modo live. Sin permiso, se solicita activarlo antes de continuar.
- La detección de solicitudes de extractos se realiza mediante reglas sobre la pregunta. Otras formulaciones pueden entrar en el flujo general.
- Las coincidencias por términos se conservan sin que el modelo las filtre. La selección temática añade hasta ocho citas; el total final puede superar ocho extractos.
- Cuando no cabe todo el documento, la revisión temática es parcial y prioriza pasajes con coincidencias. No se garantiza encontrar todas las alusiones conceptuales.
- Esta ruta no consulta Firecrawl, aunque esté activado el permiso web.
- Los errores del proveedor, la cancelación o el tiempo máximo interrumpen la operación. Las citas que no coinciden literalmente provocan un error, no se muestran como resultados válidos.

## Código de referencia

- [Envío desde Ask y preparación de tarjetas](src/AskAnything.tsx)
- [Validación, persistencia y respuesta de la API](server/routes/research.ts)
- [Selección de la ruta documental](server/agents/research.ts)
- [Búsqueda, revisión temática y validación literal](server/services/document-search.ts)
- [Interpretación y deduplicación de resultados en el frontend](src/document-search-results.ts)
- [Prompt de generación de términos](server/prompts/document-query.md)
- [Prompt de extracción](server/prompts/document-extraction.md)
