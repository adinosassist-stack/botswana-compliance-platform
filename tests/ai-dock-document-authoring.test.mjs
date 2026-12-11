import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const source=await readFile(new URL("../public/js/thebe-live-voice.js",import.meta.url),"utf8");
test("document authoring requires the server-rendered document capability",()=>{
 assert.match(source,/meta\[name="thebe-general-ai-documents-enabled"\]/);
 assert.match(source,/function documentAuthoringAvailable\(\)/);
});
test("same-session revisions send prior turns and the previous structured document",()=>{
 assert.match(source,/documentMode:true,conversationHistory:priorTurns,previousDocument:activeDocument/);
 assert.match(source,/activeDocument=result\.document/);
 assert.match(source,/activeDocument=null/);
});
test("document preview exposes editable sections and copies the rendered document",()=>{
 assert.match(source,/function renderDocumentPreview\(documentModel\)/);
 assert.match(source,/el\("textarea","thebe-ai-document-block"\)/);
 assert.match(source,/activeDocument\.blocks\[index\]\.text=field\.value/);
 assert.match(source,/Copy document/);
});
