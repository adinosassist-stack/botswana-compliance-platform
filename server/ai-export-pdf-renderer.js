/** PDF-only renderer with the existing locked pdf-lib dependency.
 * Standard Helvetica covers WinAnsi Latin characters, NOT arbitrary Unicode.
 * Normalize equivalent accented letters; refuse unsupported glyphs instead of
 * silently substituting, and retain explicit paragraph line breaks.
 */
import {Buffer} from "node:buffer";
import {PDFDocument,StandardFonts} from "pdf-lib";
import {validateExportDocument} from "./ai-document-export-model.js";
export async function renderAiPdf(model){
 const checked=validateExportDocument(model);
 if(!checked.ok)throw new Error(checked.reason);
 const doc=checked.value;
 const pdf=await PDFDocument.create();
 const font=await pdf.embedFont(StandardFonts.Helvetica);
 const supported=new Set(font.getCharacterSet());
 const lines=[doc.title,
  ...(doc.recipient?["To: "+doc.recipient]:[]),
  ...(doc.date?[doc.date]:[]),
  ...(doc.subject?["Subject: "+doc.subject]:[]),
  ...doc.blocks.map(x=>x.type==="bullet"?"- "+x.text:x.text),
  ...(doc.references.length?["References"]:[]),
  ...doc.references.map(r=>r.label+" - "+r.url)];
 let page=pdf.addPage([595.28,841.89]),y=790;
 function draw(line,spacing){
  if(y<60){page=pdf.addPage([595.28,841.89]);y=790}
  if(line)page.drawText(line,{x:52,y,size:11,font});
  y-=spacing;
 }
 for(const text of lines){
  const paragraphs=text.normalize("NFC").replace(/\r\n?/g,"\n").replace(/\t/g,"    ").split("\n");
  for(const paragraph of paragraphs){
   if(Array.from(paragraph).some(char=>!supported.has(char.codePointAt(0))))
    throw new Error("pdf_unicode_font_required");
   const words=paragraph.split(/ +/).filter(Boolean);
   if(words.some(word=>font.widthOfTextAtSize(word,11)>490))throw new Error("pdf_word_too_long");
   let line="";
   for(const word of words){
    const candidate=line?line+" "+word:word;
    if(line&&font.widthOfTextAtSize(candidate,11)>490){draw(line,18);line=word}
    else line=candidate;
   }
   draw(line,18);
  }
  y-=7;
 }
 return Buffer.from(await pdf.save());
}
