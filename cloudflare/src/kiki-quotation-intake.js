// Extract editable suggestions from a typed request or an existing voice transcript.
// No model call, pricing/identity confirmation, hidden instructions, or save.
// Untrusted enquiry content is data only; an owner UI must confirm selections.
const safe=x=>typeof x==='string'&&x.trim()===x&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(x);
function shownPrice(raw){
 // Only explicit pula numbers; never infer thousands, taxes, discounts or other currency.
 if(!/^(?:0|[1-9]\d{0,7}|[1-9]\d{0,2}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(raw))return null;
 const [p,c='']=raw.replace(/,/g,'').split('.');const minor=Number(p)*100+Number(c.padEnd(2,'0'));
 return Number.isSafeInteger(minor)&&minor<=1_000_000_000?minor:null;
}
export function suggestQuotationIntake({transcript,source}={}){
 if(!['owner_text','owner_voice_transcript','customer_enquiry'].includes(source)||typeof transcript!=='string'||transcript.length===0||transcript.length>4000||
   /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e]/.test(transcript))return {state:'needs_clear_input',items:[],priceAuthority:false,saveAuthorized:false};
 // Normalize common dictated punctuation and explicit item conjunctions only.
 const normalized=transcript.replace(/^(prepare (?:a )?quote for\s+[^:;\n]{1,90}):\s*/i,'$1; ')
   .replace(/\s+and\s+(?=(?:[1-9]\d{0,2}\s+(?:x\s+)?[^;\n]+?\s+at\s+P\d|delivery\s+at\s+P\d))/gi,'; ');
 const lines=normalized.split(/[;\n]+/).map(x=>x.trim()).filter(Boolean);
 let customerHint=null,locationHint=null;const items=[],unresolved=[];
 // Deliberately small grammar: "customer: ...", "location: ...",
 // "2 x product at P1,200", "1 x delivery" (unpriced).
 for(const raw of lines){
  if(!safe(raw)){unresolved.push('Review an unclear line.');continue;}
  let m=raw.match(/^(?:prepare (?:a )?quote for|customer:)\s+(.{1,90})$/i);
  if(m){if(customerHint!==null&&customerHint!==m[1]){customerHint=null;unresolved.push('Choose one customer.')}else customerHint=m[1];continue}
  m=raw.match(/^(?:location|delivery location):\s*(.{1,120})$/i);
  if(m){if(locationHint!==null&&locationHint!==m[1]){locationHint=null;unresolved.push('Confirm one location.')}else locationHint=m[1];continue}
  m=raw.match(/^([1-9]\d{0,2})\s+(?:x\s+)?(.{1,100}?)(?:\s+at\s+P([\d,.]+))?$/i);
  if(!m){const priced=raw.match(/^(delivery)\s+at\s+P([\d,.]+)$/i);if(priced)m=[raw,null,priced[1],priced[2]];}
  if(!m){unresolved.push('Confirm item, quantity or price for an unclear line.');continue}
  const description=m[2].trim(),qty=m[1]===null?null:Number(m[1]),parsed=m[3]===undefined?null:shownPrice(m[3]);
  // A malformed price phrase must never become a product name or price.
  if(/\bat\s+(?:P|BWP|USD|R|ZAR)\b/i.test(description)||/\bat\s+P\d/i.test(description)){unresolved.push('Confirm an exact pula price.');continue;}
  if(m[3]!==undefined&&parsed===null){unresolved.push('Confirm an exact pula price.');continue;}
  if(items.length>=12){unresolved.push('Confirm no more than 12 items per quotation.');continue;}
  items.push({descriptionHint:description,quantityHint:qty,explicitPriceHintMinor:parsed,priceSource:parsed===null?'missing':'unverified_input',quantityConfirmed:false,ownerPriceConfirmed:false});
 }
 const questions=[...unresolved];
 if(customerHint===null)questions.push('Select the correct customer.');
 else questions.push('Verify the customer against workspace records.');
 if(locationHint===null)questions.push('Confirm the job or delivery location.');
 if(!items.length||items.some(i=>i.quantityHint===null))questions.push('Confirm requested items and quantities.');
 if(items.some(i=>i.explicitPriceHintMinor===null))questions.push('Select approved catalogue products or confirm prices.');
 if(items.some(i=>i.explicitPriceHintMinor!==null))questions.push('Confirm explicitly stated prices; enquiry prices are not authority.');
 return {state:'suggestions_only',source,customerHint,locationHint,items,questions:[...new Set(questions)],priceAuthority:false,customerVerified:false,saveAuthorized:false,sendAuthorized:false};
}
