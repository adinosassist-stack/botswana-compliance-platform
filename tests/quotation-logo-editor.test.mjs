import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {normalizeQuotationLogoLayout,validateLogoUploadMetadata,inspectLogoSignature} from "../public/js/quotation-logo-layout.mjs";
import {mountQuotationLogoEditor} from "../public/js/quotation-logo-editor.mjs";
const source=readFileSync(new URL("../public/js/quotation-logo-editor.mjs",import.meta.url),"utf8");
test("editor imports without DOM access and refuses missing root",()=>{
 assert.equal(typeof mountQuotationLogoEditor,"function");
 assert.throws(()=>mountQuotationLogoEditor(null),/invalid_logo_editor_root/);
});
test("upload, resize, move, reset, save and keyboard controls wired",()=>{
 for(const token of ["type:'file'","type:'range'","pointerdown","pointermove","pointercancel","ArrowLeft","ArrowRight","Reset position","onUpload(selectedFile)","onSave(settings)"])
  assert.ok(source.includes(token),"expected control "+token);
});
test("file metadata and geometry guards remain active",()=>{
 assert.equal(validateLogoUploadMetadata({type:"image/webp",size:1000,width:800,height:400}).aspectRatio,2);
 assert.throws(()=>inspectLogoSignature(new Uint8Array(20),"image/png"),/invalid_logo_signature/);
 const rect=normalizeQuotationLogoLayout({xPercent:99,yPercent:99,widthPercent:60},612.24,858.96,2);
 assert.ok(rect.xPercent+rect.widthPercent<=100);
 assert.ok(rect.yPercent+rect.heightPercent<=100);
});
test("no silent uploads or storage of private company logo",()=>{
 assert.doesNotMatch(source,/localStorage|sessionStorage|fetch\(/);
 assert.match(source,/typeof options.onUpload!=='function'/);
});
test("width and height readouts reflect clamped geometry and save requires upload adapter",()=>{
 assert.match(source,/dimensions\.textContent=/);
 assert.match(source,/Width .*60%.*Height .*30%/);
 assert.match(source,/typeof options\.onUpload==='function'/);
 assert.match(source,/proportions locked/);
});

test("editor supports authenticated image reload and disables save during active request",()=>{
 assert.match(source,/options\.initialLogoBlob/);
 assert.match(source,/Saved company logo loaded/);
 assert.match(source,/saving=true/);
 assert.match(source,/finally\{saving=false;paint\(\)\}/);
});

test("PDF preview is explicitly user initiated and disabled for unsaved changes",()=>{
 assert.match(source,/Download PDF preview/);
 assert.match(source,/previewPdf\.disabled=dirty\|\|saving\|\|previewing/);
 assert.match(source,/previewPdf\.addEventListener\('click'/);
 assert.match(source,/typeof options\.onPreviewPdf/);
 assert.match(source,/quotation-logo-preview\.pdf/);
});

test("asynchronous logo save snapshots layout and never clears newer edits",()=>{
 assert.match(source,/const revision=editRevision,selectedFile=file,savedLayout=\{\.\.\.layout\},savedRatio=ratio/);
 assert.match(source,/await options\.onUpload\(selectedFile\)/);
 assert.match(source,/layout:savedLayout,aspectRatio:savedRatio/);
 assert.match(source,/if\(editRevision===revision\)/);
 assert.match(source,/Newer logo changes are not saved\. Save again\./);
 assert.match(source,/if\(!dirty\|\|saving\|\|typeof options\.onSave/);
});


test("saved image decode and replacement cannot overlap; save is blocked until decode settles",async()=>{
 const savedDocument=globalThis.document,savedImage=globalThis.Image;
 const nodes=[],decodes=[];
 function node(tag){
  const n={tag,attrs:{},style:{},events:{},children:[],disabled:false,
   setAttribute(k,v){this.attrs[k]=v},append(...xs){this.children.push(...xs)},
   replaceChildren(...xs){this.children=xs},addEventListener(k,fn){this.events[k]=fn}};
  nodes.push(n);return n;
 }
 globalThis.document={createElement:node,querySelector:()=>null};
 globalThis.Image=class{set src(value){this.url=value;decodes.push(this)}};
 let editor;
 try{
  const png=new Uint8Array(32);png.set([137,80,78,71,13,10,26,10]);
  const blob=new Blob([png],{type:"image/png"});
  editor=mountQuotationLogoEditor(node("root"),{companyId:"tenant-a",logoAssetId:"saved",
   initialLogoBlob:blob,initialAspectRatio:2,onUpload:async()=>({logoAssetId:"new"}),onSave:async()=>{}});
  const input=nodes.find(n=>n.attrs.type==="file"),save=nodes.find(n=>n.textContent==="Save company logo");
  const status=nodes.find(n=>n.attrs.class==="qle-status");
  assert.equal(input.disabled,true);assert.equal(save.disabled,true);
  input.files=[blob];await input.events.change();
  assert.equal(decodes.length,1,"initial image decode is exclusive");
  Object.assign(decodes[0],{naturalWidth:100,naturalHeight:50});decodes[0].onload();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(input.disabled,false);assert.equal(status.textContent,"Saved company logo loaded.");
  const selection=input.events.change();assert.equal(input.disabled,true);assert.equal(save.disabled,true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(decodes.length,2);
  await input.events.change();assert.equal(decodes.length,2,"second selection cannot race");
  Object.assign(decodes[1],{naturalWidth:120,naturalHeight:60});decodes[1].onload();await selection;
  assert.equal(input.disabled,false);assert.equal(save.disabled,false);
  assert.match(status.textContent,/not saved/);
  const failure=input.events.change();await new Promise(resolve=>setImmediate(resolve));
  decodes[2].onerror();await failure;
  assert.equal(input.disabled,false);assert.equal(save.disabled,false,"prior valid preview remains saveable");
  assert.match(status.textContent,/Logo rejected/);
 }finally{editor?.destroy();if(savedDocument===undefined)delete globalThis.document;else globalThis.document=savedDocument;
  if(savedImage===undefined)delete globalThis.Image;else globalThis.Image=savedImage}
});
