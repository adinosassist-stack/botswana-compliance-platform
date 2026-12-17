/** Generate editable office files and text PDFs in a trusted Node worker.
 * Dependencies are dynamically imported so the public runtime is unaffected.
 * This module does not authorize requests, store files or expose downloads.
 */
import {validateExportDocument} from "./ai-document-export-model.js";
export async function renderAiDocument(model, format) {
 const checked=validateExportDocument(model);
 if(!checked.ok)throw new Error(checked.reason);
 const doc=checked.value;
 if(format==="docx"){
   const {Document,Paragraph,TextRun,Packer,HeadingLevel}=await import("docx");
   const children=[new Paragraph({text:doc.title,heading:HeadingLevel.TITLE})];
   if(doc.recipient)children.push(new Paragraph({text:"To: "+doc.recipient}));
   if(doc.date)children.push(new Paragraph({text:doc.date}));
   if(doc.subject)children.push(new Paragraph({text:"Subject: "+doc.subject}));
   for(const block of doc.blocks){
     children.push(new Paragraph({
       children:[new TextRun(block.text)],
       ...(block.type==="heading"?{heading:HeadingLevel.HEADING_2}:{}),
       ...(block.type==="bullet"?{bullet:{level:0}}:{})
     }));
   }
   if(doc.references.length){
     children.push(new Paragraph({text:"References",heading:HeadingLevel.HEADING_2}));
     for(const ref of doc.references)children.push(new Paragraph({text:ref.label+" — "+ref.url}));
   }
   return Buffer.from(await Packer.toBuffer(new Document({sections:[{children}]})));
 }
 if(format==="pptx"){
   const {default:PptxGenJS}=await import("pptxgenjs");
   const pptx=new PptxGenJS();pptx.layout="LAYOUT_WIDE";
   pptx.author="Thebe Desk";
   const items=[{type:"heading",text:doc.title},
     ...(doc.recipient?[{type:"paragraph",text:"To: "+doc.recipient}]:[]),
     ...(doc.date?[{type:"paragraph",text:doc.date}]:[]),
     ...(doc.subject?[{type:"paragraph",text:"Subject: "+doc.subject}]:[]),...doc.blocks,
     ...doc.references.map(r=>({type:"bullet",text:r.label+" — "+r.url}))];
   // One content item per slide prevents unbounded overflow of generated text.
   if(items.length>40)throw new Error("too_many_slides");
   for(const item of items){
     const slide=pptx.addSlide();
     slide.addText(item.text,{x:0.8,y:0.7,w:11.7,h:5.8,
       fontSize:item.type==="heading"?28:18,breakLine:false,
       valign:"top",margin:0.1,fit:"shrink"});
   }
   return Buffer.from(await pptx.write({outputType:"nodebuffer"}));
 }
 if(format==="pdf"){
   const {renderAiPdf}=await import("./ai-export-pdf-renderer.js");
   return renderAiPdf(doc);
 }
 throw new Error("unsupported_format");
}
