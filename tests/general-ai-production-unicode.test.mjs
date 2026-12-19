import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {PDFDocument,PDFName,PDFDict,PDFArray,PDFRawStream,decodePDFRawStream} from "pdf-lib";
import {NOTO_SANS_REGULAR_BASE64} from "../server/assets/ai-pdf-noto-sans-regular.js";
import {renderProductionAiPdf} from "../server/ai-export-production-pdf-renderer.js";
const model={documentType:"letter",title:"Šoma le Botswana — Łódź · Ελληνικά · Кириллица",recipient:"Mma Môtshabi",date:"19 December 2026",subject:"Cafe\u0301 — Āfrika Ḿ",language:"en",blocks:[{type:"paragraph",text:"Žofia, Łukasz, Ārā, ẞ, Ǎ, Ṅ. Ελληνικά, Кириллица."}],references:[]};
const decode=stream=>new TextDecoder().decode(decodePDFRawStream(stream).decode());
test("pinned upstream font bytes, upstream OFL and dependency lock are reproducible",()=>{
 const hash=createHash("sha256").update(Buffer.from(NOTO_SANS_REGULAR_BASE64,"base64")).digest("hex");
 assert.equal(hash,"b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5");
 const license=readFileSync(new URL("../server/assets/NotoSans-OFL.txt",import.meta.url),"utf8");
 assert.match(license,/The Noto Project Authors/);
 assert.match(license,/SIL OPEN FONT LICENSE Version 1\.1/);
 const lock=JSON.parse(readFileSync(new URL("../package-lock.json",import.meta.url),"utf8"));
 assert.equal(lock.packages["node_modules/@pdf-lib/fontkit"].version,"1.1.1");
 assert.equal(lock.packages["node_modules/@pdf-lib/fontkit"].integrity,"sha512-KjMd7grNapIWS/Dm0gvfHEilSyAmeLvrEGVcqLGi0VYebuqqzTbgF29efCx7tvx+IEbG3zQciRSWl3GkUSvjZg==");
});
test("embedded CID font and actual PDF content preserve supported text through ToUnicode",async()=>{
 const bytes=await renderProductionAiPdf(model);
 const pdf=await PDFDocument.load(bytes);assert.equal(pdf.getPageCount(),1);
 const page=pdf.getPages()[0],fonts=page.node.Resources().lookup(PDFName.of("Font"),PDFDict);
 const maps=new Map();
 for(const [name,ref] of fonts.entries()){
  const font=pdf.context.lookup(ref,PDFDict);
  assert.equal(font.get(PDFName.of("Subtype")).toString(),"/Type0");
  const descendant=font.lookup(PDFName.of("DescendantFonts"),PDFArray).lookup(0,PDFDict);
  const descriptor=descendant.lookup(PDFName.of("FontDescriptor"),PDFDict);
  assert.ok(descriptor.lookup(PDFName.of("FontFile2"),PDFRawStream).getContents().length>0);
  const cmap=decode(font.lookup(PDFName.of("ToUnicode"),PDFRawStream));
  const map=new Map();
  for(const m of cmap.matchAll(/beginbfchar\s*([\s\S]*?)endbfchar/g)){
   for(const pair of m[1].matchAll(/<([0-9A-Fa-f]{4})>\s+<([0-9A-Fa-f]+)>/g)){
    const units=pair[2].match(/.{4}/g);
    map.set(pair[1].toUpperCase(),String.fromCharCode(...units.map(x=>parseInt(x,16))));
   }
  }
  assert.ok(map.size>0);
  maps.set(name.toString(),map);
 }
 const content=page.node.Contents().asArray().map(ref=>decode(pdf.context.lookup(ref,PDFRawStream))).join("\n");
 const actual=[];
 for(const m of content.matchAll(/(\/[^\s]+) 11 Tf[\s\S]*?<([0-9A-Fa-f]+)> Tj/g)){
  const map=maps.get(m[1]);assert.ok(map);
  actual.push(m[2].match(/.{4}/g).map(k=>{const value=map.get(k.toUpperCase());assert.notEqual(value,undefined);return value}).join(""));
 }
 assert.deepEqual(actual,[model.title,"To: "+model.recipient,model.date,"Subject: "+model.subject.normalize("NFC"),model.blocks[0].text]);
});
test("unsupported shaping, residual combining marks, bidi overrides, control and emoji fail closed",async()=>{
 for(const title of ["العربية","עברית","中文","किताब","q\u0301","Name\u202Eabc","Name\u0001","Name 😀"]){
  await assert.rejects(renderProductionAiPdf({...model,title}),/pdf_unicode_font_required|invalid_pdf_document/,title);
 }
 const bytes=await renderProductionAiPdf({...model,title:"Letter",blocks:[{type:"paragraph",text:"Š".repeat(1000)}]});
 assert.ok((await PDFDocument.load(bytes)).getPageCount()<=25);
});
