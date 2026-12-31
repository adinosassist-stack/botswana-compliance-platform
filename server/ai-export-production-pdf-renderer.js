/** Worker-safe PDF output using a pinned, embedded OFL Noto Sans font.
 * Supported left-to-right scripts are deliberately bounded. Unsupported
 * glyphs, residual combining sequences and controls fail before persistence;
 * this does not claim bidirectional, complex-script or universal Unicode support. */
import {PDFDocument} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {NOTO_SANS_REGULAR_BASE64} from "./assets/ai-pdf-noto-sans-regular.js";
import {validateAiDocumentModel} from "../shared/ai-document-model.js";
const MAX_PAGES=25,MAX_CHARS=40000,MAX_BYTES=4*1024*1024;
const FONT_SIZE=11,LINE_WIDTH=490,MAX_LINE_CODEPOINTS=256;
// These scripts are left-to-right and can use the renderer's bounded
// codepoint line layout after NFC; do not attempt visual-order reversal.
const safeScript=/^(?:\p{Script=Latin}|\p{Script=Greek}|\p{Script=Cyrillic}|\p{Script=Common})$/u;
const forbidden=/[\p{C}\p{M}]/u;
let immutableFontBytes;
function fontBytes(){
 if(!immutableFontBytes)immutableFontBytes=Uint8Array.from(atob(NOTO_SANS_REGULAR_BASE64),ch=>ch.charCodeAt(0));
 return immutableFontBytes;
}
export async function renderProductionAiPdf(model){
 const checked=validateAiDocumentModel(model);
 if(!checked.ok||checked.value.documentType==="presentation")throw Error("invalid_pdf_document");
 const doc=checked.value;
 const lines=[doc.title,...(doc.recipient?["To: "+doc.recipient]:[]),...(doc.date?[doc.date]:[]),
 ...(doc.subject?["Subject: "+doc.subject]:[]),...doc.blocks.map(x=>x.type==="bullet"?"• "+x.text:x.text),
 ...(doc.references.length?["References"]:[]),...doc.references.map(r=>r.label+" - "+r.url)];
 if(lines.reduce((n,l)=>n+l.length,0)>MAX_CHARS)throw Error("pdf_text_limit");
 const normalized=lines.map(value=>value.normalize("NFC").replace(/\r\n?/g,"\n").replace(/\t/g,"    "));
 if(normalized.reduce((n,l)=>n+l.length,0)>MAX_CHARS)throw Error("pdf_text_limit");
 const pdf=await PDFDocument.create();
 pdf.registerFontkit(fontkit);
 const font=await pdf.embedFont(fontBytes(),{subset:true,features:{liga:false,clig:false,calt:false}});
 const supported=new Set(font.getCharacterSet());
 let page=null,y=0,pages=0;
 const line=text=>{
  if(y<60){if(++pages>MAX_PAGES)throw Error("pdf_page_limit");page=pdf.addPage([595.28,841.89]);y=790;}
  if(text)page.drawText(text,{x:52,y,size:FONT_SIZE,font});y-=17;
 };
 for(const value of normalized){
  for(const paragraph of value.split("\n")){
   const chars=[...paragraph];
   for(const ch of chars){
    if(forbidden.test(ch)||!safeScript.test(ch)||!supported.has(ch.codePointAt(0)))throw Error("pdf_unicode_font_required");
   }
   if(!chars.length){line("");continue;}
   // Binary search bounded codepoint prefixes; do not reshape the growing
   // entire line for each individual character. Width is measured with the
   // same actual embedded font used to draw the selected text.
   for(let offset=0;offset<chars.length;){
    let lo=1,hi=Math.min(MAX_LINE_CODEPOINTS,chars.length-offset),count=0;
    while(lo<=hi){
     const mid=Math.floor((lo+hi)/2),text=chars.slice(offset,offset+mid).join("");
     if(font.widthOfTextAtSize(text,FONT_SIZE)<=LINE_WIDTH){count=mid;lo=mid+1;}else hi=mid-1;
    }
    if(!count)throw Error("pdf_text_limit");
    line(chars.slice(offset,offset+count).join(""));offset+=count;
   }
  }
  y-=6;
 }
 const bytes=await pdf.save();
 if(bytes.byteLength>MAX_BYTES)throw Error("pdf_size_limit");
 return bytes;
}
