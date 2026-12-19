/** Worker-safe, bounded PDF output. Canonically equivalent text is normalized;
 * missing glyphs are rejected, never replaced. Full Unicode font coverage
 * remains a separate licensed-font qualification gate. */
import {PDFDocument,StandardFonts} from "pdf-lib";
import {validateExportDocument} from "./ai-document-export-model.js";
const MAX_PAGES=25,MAX_CHARS=40000,MAX_BYTES=4*1024*1024;
export async function renderProductionAiPdf(model){
 const checked=validateExportDocument(model);
 if(!checked.ok||checked.value.documentType==="presentation")throw Error("invalid_pdf_document");
 const doc=checked.value,pdf=await PDFDocument.create();
 const font=await pdf.embedFont(StandardFonts.Helvetica),supported=new Set(font.getCharacterSet());
 const lines=[doc.title,...(doc.recipient?["To: "+doc.recipient]:[]),...(doc.date?[doc.date]:[]),
 ...(doc.subject?["Subject: "+doc.subject]:[]),...doc.blocks.map(x=>x.type==="bullet"?"• "+x.text:x.text),
 ...(doc.references.length?["References"]:[]),...doc.references.map(r=>r.label+" - "+r.url)];
 if(lines.reduce((n,l)=>n+l.length,0)>MAX_CHARS)throw Error("pdf_text_limit");
 let page=null,y=0,pages=0;
 const line=text=>{
  if(y<60){if(++pages>MAX_PAGES)throw Error("pdf_page_limit");page=pdf.addPage([595.28,841.89]);y=790;}
  if(text)page.drawText(text,{x:52,y,size:11,font});y-=17;
 };
 for(const value of lines){
  const paragraphs=value.normalize("NFC").replace(/\r\n?/g,"\n").replace(/\t/g,"    ").split("\n");
  for(const paragraph of paragraphs){
   let current="";
   for(const ch of paragraph){
    if(!supported.has(ch.codePointAt(0)))throw Error("pdf_unicode_font_required");
    const candidate=current+ch;
    if(current&&font.widthOfTextAtSize(candidate,11)>490){line(current);current=ch;}
    else current=candidate;
   }
   line(current);
  }
  y-=6;
 }
 const bytes=await pdf.save();
 if(bytes.byteLength>MAX_BYTES)throw Error("pdf_size_limit");
 return bytes;
}
