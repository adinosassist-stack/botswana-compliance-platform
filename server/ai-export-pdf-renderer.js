/** PDF-only renderer using the existing locked pdf-lib dependency. */
import {PDFDocument,StandardFonts} from "pdf-lib";
import {validateExportDocument} from "./ai-document-export-model.js";
export async function renderAiPdf(model){
 const checked=validateExportDocument(model);
 if(!checked.ok)throw new Error(checked.reason);
 const doc=checked.value;
     const pdf=await PDFDocument.create();
   const font=await pdf.embedFont(StandardFonts.Helvetica);
   const lines=[doc.title,
     ...(doc.recipient?["To: "+doc.recipient]:[]),
     ...(doc.date?[doc.date]:[]),
     ...(doc.subject?["Subject: "+doc.subject]:[]),
     ...doc.blocks.map(x=>x.type==="bullet"?"- "+x.text:x.text),
     ...(doc.references.length?["References"]:[]),
     ...doc.references.map(r=>r.label+" - "+r.url)];
   let page=pdf.addPage([595.28,841.89]),y=790;
   for(const text of lines){
     // Standard Helvetica cannot encode all Unicode; reject rather than corrupt.
     if(/[^\x20-\x7E]/.test(text))throw new Error("pdf_unicode_font_required");
     const words=text.split(/\s+/);let line="";
     // Reject unbreakable words that exceed the printable width.
     if(words.some(word=>font.widthOfTextAtSize(word,11)>490))throw new Error("pdf_word_too_long");
     for(const word of words){
       const candidate=line?line+" "+word:word;
       if(font.widthOfTextAtSize(candidate,11)>490 && line){
         if(y<60){page=pdf.addPage([595.28,841.89]);y=790}
         page.drawText(line,{x:52,y,size:11,font});y-=18;line=word;
       }else line=candidate;
     }
     if(line){if(y<60){page=pdf.addPage([595.28,841.89]);y=790}
       page.drawText(line,{x:52,y,size:11,font});y-=25;}
   }
   return Buffer.from(await pdf.save());
 }
