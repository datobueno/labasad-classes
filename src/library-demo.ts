import sample from "./document.json";

export type ReadingDocument = typeof sample;

export type LibrarySource = {
  id: string;
  document: ReadingDocument;
  label: string;
  lang: "es" | "en";
  remote?: boolean;
  pages?: import("./api").Page[];
  extractionStatus?: string;
  mimeType?: string;
};

export type LibraryFolder = {
  id: string;
  name: string;
  children: LibraryEntry[];
};

export type LibraryEntry = LibraryFolder | LibrarySource;

export const exampleSource: LibrarySource = {
  id: "reader-example",
  document: sample,
  label: "Material de lectura",
  lang: "en",
};

function source(id: string, title: string, paragraph: string): LibrarySource {
  return {
    id,
    label: title,
    lang: "es",
    document: {
      title,
      subtitle: "Material de práctica",
      authors: "Taller Estudio Norte",
      sections: [{ title: "Notas de trabajo", paragraphs: [paragraph] }],
    },
  };
}

export const demoLibrary: LibraryFolder[] = [
  {
    id: "research",
    name: "Investigación",
    children: [
      {
        id: "fieldwork",
        name: "Lecturas",
        children: [
          source("interview", "Artículo de referencia", "Pide a la persona que cuente la última vez que intentó organizar sus lecturas. Anota sus palabras y pregunta qué hizo a continuación."),
          source("notes", "Notas de campo", "En la sesión del martes observamos que varias personas copiaban citas en un cuaderno para volver a ellas más tarde."),
        ],
      },
      exampleSource,
      source("synthesis", "Entrevistas", "Agrupa las observaciones que describan la misma dificultad. Conserva una cita de apoyo para cada grupo."),
      source("team-blog", "Blog del equipo", "Esta semana probamos tres formas de guardar referencias durante una lectura compartida."),
      source("documentation", "Documentación", "Cada ficha de lectura recoge una referencia, el contexto del pasaje y una pregunta para debatir."),
    ],
  },
  {
    id: "design",
    name: "Proyectos",
    children: [
      {
        id: "exercises",
        name: "En curso",
        children: [
          source("mapping", "Plan del proyecto", "Dibuja el recorrido desde la biblioteca hasta una fuente abierta. Señala dónde puede regresar la persona."),
          source("test", "Actas", "Pide a una compañera que encuentre una lectura del taller. Observa qué nombres usa para describir las carpetas."),
          source("keyboard", "Seguimiento", "Comprueba el orden de tabulación y que cada acción muestre un indicador de foco visible."),
          source("prototype", "Resumen", "En la próxima sesión probaremos la versión compacta de la biblioteca con documentos largos."),
        ],
      },
    ],
  },
  {
    id: "references",
    name: "Referencias",
    children: [source("gallery", "Guías", "Elige dos composiciones con jerarquías distintas y explica cómo guían la lectura.")],
  },
  {
    id: "archive",
    name: "Archivo",
    children: [source("minutes", "Material de consulta", "El grupo acordó conservar una nota breve de cada sesión junto a las lecturas comentadas.")],
  },
  {
    id: "resources",
    name: "Recursos",
    children: [source("agenda", "Plantillas", "Empezaremos con una lectura individual y cerraremos con una conversación sobre las preguntas que surgieron.")],
  },
];
