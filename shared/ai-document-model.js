/** Shared bounded document model used by AI authoring and private export rendering. */
export const AI_DOCUMENT_TYPES=Object.freeze(["report","letter","research","proposal","presentation"]);
const BLOCK_TYPES=new Set(["heading","paragraph","bullet"]);
const cleanText=(value,max)=>typeof value==="string"&&value.length>0&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
const optionalText=(value,max)=>value==null?"":typeof value==="string"&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)?value:"invalid";
export function validateAiDocumentModel(input){
 if(!input||typeof input!=="object"||Array.isArray(input))return {ok:false,reason:"invalid_document"};
 const allowed=new Set(["documentType","title","recipient","date","subject","language","blocks","references"]);
 if(Object.keys(input).some(key=>!allowed.has(key)))return {ok:false,reason:"invalid_document_fields"};
 if(!AI_DOCUMENT_TYPES.includes(input.documentType)||!cleanText(input.title,160)||
    !Array.isArray(input.blocks)||input.blocks.length<1||input.blocks.length>300)
  return {ok:false,reason:"invalid_document"};
 const recipient=optionalText(input.recipient,180),date=optionalText(input.date,80),
  subject=optionalText(input.subject,240),language=optionalText(input.language,24);
 if([recipient,date,subject,language].includes("invalid"))return {ok:false,reason:"invalid_document_metadata"};
 let chars=input.title.length+recipient.length+date.length+subject.length;
 const blocks=[];
 for(const block of input.blocks){
  if(!block||typeof block!=="object"||Array.isArray(block)||
     Object.keys(block).some(key=>!["type","text"].includes(key))||
     !BLOCK_TYPES.has(block.type)||!cleanText(block.text,12000)||
     (block.type==="heading"&&block.text.length>240))return {ok:false,reason:"invalid_document_block"};
  chars+=block.text.length;
  if(chars>120000)return {ok:false,reason:"document_too_large"};
  blocks.push({type:block.type,text:block.text});
 }
 const references=input.references??[];
 if(!Array.isArray(references)||references.length>100)return {ok:false,reason:"invalid_document_references"};
 const safeReferences=[];
 for(const ref of references){
  if(!ref||typeof ref!=="object"||Array.isArray(ref)||
     Object.keys(ref).some(key=>!["label","url"].includes(key))||
     !cleanText(ref.label,200)||typeof ref.url!=="string"||ref.url.length>2000)
   return {ok:false,reason:"invalid_document_reference"};
  let url;
  try{url=new URL(ref.url)}catch{return {ok:false,reason:"invalid_document_reference"}}
  if(url.protocol!=="https:"||url.username||url.password||url.port||
     /^(?:localhost|.*\.localhost|.*\.local)$/i.test(url.hostname)||
     /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)||url.hostname.includes(":"))
   return {ok:false,reason:"invalid_document_reference"};
  safeReferences.push({label:ref.label,url:url.href});
 }
 return {ok:true,value:{
  documentType:input.documentType,title:input.title,recipient,date,subject,
  language:language||"en",blocks,references:safeReferences
 }};
}
export function aiDocumentPlainText(document){
 const checked=validateAiDocumentModel(document);
 if(!checked.ok)return "";
 const doc=checked.value;
 return [doc.title,doc.recipient&&"To: "+doc.recipient,doc.date,doc.subject&&"Subject: "+doc.subject,
  ...doc.blocks.map(block=>block.type==="bullet"?"• "+block.text:block.text),
  ...(doc.references.length?["References",...doc.references.map(ref=>ref.label+" — "+ref.url)]:[])
 ].filter(Boolean).join("\n\n");
}
