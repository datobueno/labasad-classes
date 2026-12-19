import sample from "./document.json";
import walkthrough from "./walkthrough.json";

export type ReadingDocument = typeof sample;

export type LibrarySource = {
  id: string;
  persistentId?: string;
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
  persistentId?: string;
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

export const demoLibrary = walkthrough.library as LibraryFolder[];

export { walkthrough };
