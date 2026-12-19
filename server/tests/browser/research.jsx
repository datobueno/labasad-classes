import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { AskAnything } from "../../../src/AskAnything";
import { api } from "../../../src/api";
import { ensureResearchDocument, restoreResearchDocument } from "../../../src/reader-source";

const root = createRoot(document.getElementById("root"));
const composer = document.getElementById("composer");
const log = document.getElementById("test-results");
const lines = [];
const assert = (condition, message) => { if (!condition) throw Error(message); };
async function until(check, label) {
  const end = Date.now() + 10000;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  throw Error(`Timed out: ${label}`);
}
function Harness({ documentId, source }) {
  const [value, setValue] = useState("");
  return <AskAnything documentId={documentId ?? null} prepareDocument={source ? signal => ensureResearchDocument(source, signal) : undefined}
    restoreDocument={source ? signal => restoreResearchDocument(source, signal) : undefined}
    value={value} onValueChange={setValue} selectedText="energía solar" highlightIds={[]}
    clearSelection={() => {}} composerContainer={composer} onOpenResults={() => {}} />;
}
function typeQuestion(question) {
  const textarea = composer.querySelector("textarea");
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(textarea, question);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}
async function submit(question) {
  typeQuestion(question);
  await until(() => !composer.querySelector("button[type=submit]").disabled, "composer enabled");
  composer.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
}
const buttons = text => [...document.querySelectorAll("button")].find(button => button.textContent.includes(text));
const messages = () => document.querySelectorAll(".ask-message");
const pass = text => { lines.push(`PASS: ${text}`); log.textContent = lines.join("\n"); };
const ownedDocuments = [];
const localSourceId = crypto.randomUUID();
const originalFetch = window.fetch;
try {
  const file = new FormData();
  file.append("file", new File(["El documento estudia energía solar y baterías."], "solar-test.txt", { type: "text/plain" }));
  const d = await api("/documents", "POST", file);
  ownedDocuments.push(d.id);
  let failHealth = true;
  window.fetch = (input, init) => {
    if (failHealth && String(input).endsWith("/api/health")) {
      failHealth = false;
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    return originalFetch(input, init);
  };
  root.render(<Harness key="initial" documentId={d.id} />);
  await until(() => document.querySelector('[role="alert"]')?.textContent.includes("No se pudo conectar con la API") && !document.querySelector("select").disabled, "initial connection failure");
  await submit("¿Qué evidencia respalda el documento?");
  await until(() => document.querySelector('[role="alert"]')?.textContent.includes("Activa el permiso"), "consent guard");
  assert(composer.querySelector("textarea").value === "¿Qué evidencia respalda el documento?", "Reconnect must preserve the draft");
  pass("Enter reconnects after an initial API failure without reloading the page");
  assert((await api(`/documents/${d.id}/conversations`)).length === 0, "Consent guard should prevent external submission");
  pass("Ask anything preserves draft and explains required existing consent");
  for (const checkbox of document.querySelectorAll('input[type="checkbox"]')) checkbox.click();
  await submit("¿Qué evidencia respalda el documento?");
  await until(() => messages().length === 2, "answer displayed");
  assert(document.querySelector(".search-results-list a").href === "https://example.com/solar-study", "Original source URL missing");
  assert(document.querySelector(".search-result-site a")?.textContent === "Solar Research", "Site name must link to the original source");
  assert(document.querySelector(".search-result-excerpt")?.textContent === "Las baterías compensan la intermitencia de la energía solar.", "Source explanation missing");
  assert(document.querySelector(".search-result-author")?.textContent === "Ana García", "Source author missing");
  assert(messages()[1].textContent.includes("[1]"), "Grounded answer missing");
  assert(composer.querySelector("textarea").value === "", "Successful question should clear draft");
  const [conversation] = await api(`/documents/${d.id}/conversations`);
  assert((await api(`/conversations/${conversation.id}/messages`))[1].research.usage.searchCalls === 1, "Search usage missing");
  pass("Real composer → /api/research → simulated GPT-OSS/Firecrawl → grounded answer and original source");
  root.render(<Harness key="reload" documentId={d.id} />);
  await until(() => messages().length === 2 && !document.querySelector("select").disabled && !document.querySelector('input[type="checkbox"]').checked, "persisted history restored");
  assert(document.querySelector(".search-results-list a"), "Source missing after remount");
  for (const checkbox of document.querySelectorAll('input[type="checkbox"]')) checkbox.click();
  pass("Conversation and websources reload from PostgreSQL");
  const priorSourceCount = document.querySelectorAll(".search-results-list li").length;
  await submit("Investiga sin resultados");
  await until(() => messages().length === 4, "empty result answer");
  assert(messages()[3].textContent.includes("No se han recuperado fuentes externas"), "Empty evidence must be explained");
  assert(document.querySelectorAll(".search-results-list li").length === priorSourceCount, "Empty results must not invent sources");
  pass("Empty search results render an explicit answer without fabricated links");
  await submit("Probar cita inválida");
  await until(() => document.querySelector('[role="alert"]')?.textContent.includes("invalid source references"), "citation error displayed");
  assert(composer.querySelector("textarea").value === "Probar cita inválida", "Failed question draft lost");
  pass("Invalid citations display an error and retain the draft");
  await submit("Probar cancelar investigación");
  await until(() => buttons("Cancelar"), "cancel button");
  await until(async () => (await api(`/conversations/${conversation.id}/messages`)).some(message => message.content === "Probar cancelar investigación" && message.research?.status === "pending"), "request started on backend");
  assert(composer.querySelector("textarea").readOnly, "Pending composer must be read only");
  buttons("Cancelar").click();
  await until(() => document.querySelector('[role="alert"]')?.textContent.includes("cancelada"), "cancel displayed");
  assert(composer.querySelector("textarea").value === "Probar cancelar investigación", "Cancelled question draft lost");
  await until(async () => (await api(`/conversations/${conversation.id}/messages`)).some(message => message.research?.error === "RESEARCH_CANCELLED"), "backend cancellation persisted");
  pass("Cancel aborts HTTP/provider work, preserves draft and persists cancellation");
  const source = { id: localSourceId, label: "Lectura", lang: "es", document: {
    title: "Lectura visible", authors: "Test", subtitle: "", sections: [{ title: "Abstract", paragraphs: ["El documento estudia energía solar y baterías."] }],
  } };
  root.render(<Harness key="local-reader" source={source} />);
  await until(() => messages().length === 0 && !document.querySelector("select").disabled && document.querySelectorAll('input[type="checkbox"]').length === 2 && !document.querySelector('input[type="checkbox"]').checked, "local reader ready");
  for (const checkbox of document.querySelectorAll('input[type="checkbox"]')) checkbox.click();
  await submit("¿Qué evidencia respalda esta lectura?");
  await until(() => messages().length === 2, "local reader answer");
  const preparedId = localStorage.getItem(`goodpoint.research-document.${localSourceId}`);
  assert(preparedId, "Local document was not prepared");
  ownedDocuments.push(preparedId);
  assert((await api(`/documents/${preparedId}/content`)).text === source.document.sections[0].paragraphs[0], "Visible document context changed");
  assert(document.querySelector(".search-result-card a, .search-results-list a"), "Prepared document answer lacks source");
  pass("Confirmed reader → Enter → prepared visible document → research API → original source");
  root.render(<Harness key="away-from-local-reader" documentId={d.id} />);
  await until(() => messages().length >= 4 && !document.querySelector("select").disabled, "other document history");
  root.render(<Harness key="return-to-local-reader" source={source} />);
  await until(() => messages().length === 2 && !document.querySelector("select").disabled, "local reader history restored");
  assert(messages()[0].textContent.includes("¿Qué evidencia respalda esta lectura?"), "Restored another document's conversation");
  assert(document.querySelector(".search-results-list a").href === "https://example.com/solar-study", "Web source lost after navigation");
  assert(localStorage.getItem(`goodpoint.research-document.${localSourceId}`) === preparedId, "Navigation must reuse the prepared document");
  pass("Leaving and returning to the local reader restores its conversation and web sources");
  log.dataset.status = "passed";
  log.textContent += "\nALL BROWSER TESTS PASSED";
} catch (error) {
  log.dataset.status = "failed";
  log.textContent += `\nFAIL: ${error.message}`;
  console.error(error);
} finally {
  window.fetch = originalFetch;
  // Only test-created records are removed; the fixture uses its own SQLite database.
  for (const id of ownedDocuments) await api(`/documents/${id}`, "DELETE");
  localStorage.removeItem(`goodpoint.research-document.${localSourceId}`);
}
