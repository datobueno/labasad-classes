import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { AskAnything } from "../../../src/AskAnything";

function Harness() {
  const [value, setValue] = useState("");
  return <AskAnything documentId={new URLSearchParams(location.search).get("documentId")}
    value={value} onValueChange={setValue} selectedText="" highlightIds={[]} clearSelection={() => {}}
    composerContainer={document.getElementById("composer")} onOpenResults={() => {}}
    onLocatePassage={passage => { window.nomicLocated = passage; }} />;
}
createRoot(document.getElementById("root")).render(<Harness />);
