import {validateQuotationCustomPage,QUOTATION_CUSTOM_DEFAULT_COPY,QUOTATION_CUSTOM_MAX_ITEMS} from '../../public/js/quotation-customizable-page-model.mjs';
// Unmounted source-only candidate. Trusted host resolves explicit owner selection,
// current tenant catalogue or owner-confirmed prices, customer, company template.
// A model/enquiry never provides a price, customer identity, bank or terms authority.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const ver=x=>Number.isSafeInteger(x)&&x>0;
const text=(x,max)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(x);
const money=n=>Number.isSafeInteger(n)&&n>=0&&n<=1_000_000_000;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const fmt=n=>(n/100).toFixed(2);
const rawDigest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),x=>x.toString(16).padStart(2,'0')).join('');
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=x=>{throw Error(x)};
const scoped=(p)=>{if(p?.role!=='owner'||!id(p.id)||!id(p.tenantId))fail('kiki_quote_owner_required');return {tenantId:p.tenantId,ownerId:p.id}};
const missing=(fields)=>({state:'needs_details',questions:[...new Set(fields)],persisted:false,issueAuthorized:false,sendAuthorized:false});
export function createKikiQuotationPreparer({loadEvidence,verifyOwner,loadApproval,readDraft,createDraft,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if([loadEvidence,verifyOwner,loadApproval,readDraft,createDraft,businessClock].some(x=>typeof x!=='function'))fail('kiki_quote_configuration_required');
 async function owner(p){if(privatePilotEnabled!==true)fail('kiki_quote_disabled');const s=scoped(p);if(await verifyOwner(p)!==true)fail('kiki_quote_owner_required');return s;}
 async function build(p,selectionId){
  const s=await owner(p);if(!id(selectionId))fail('kiki_quote_selection_required');
  const e=structuredClone(await loadEvidence({...s,selectionId})),sel=e?.selection,at=now();
  if(!sel||sel.tenantId!==s.tenantId||sel.ownerId!==s.ownerId||sel.id!==selectionId||sel.ownerSelected!==true||
    !ver(sel.revision)||!ver(sel.expiresAt)||sel.expiresAt<=at)fail('kiki_quote_selection_required');
  const questions=[],customer=e.customer,template=e.template;
  if(!customer||customer.tenantId!==s.tenantId||customer.id!==sel.customerId||customer.active!==true||!ver(customer.revision)||customer.revision!==sel.customerRevision||
    !text(customer.name,90)||!text(customer.phone,50))questions.push('Confirm the customer name and contact number.');
  if(!text(sel.location,120))questions.push('Confirm the delivery or job location.');
  // Every copy key supplied by the current tenant template, never fall through
  // to Lovely Tombstones sample branding, banking, footer or terms.
  const keys=Object.keys(QUOTATION_CUSTOM_DEFAULT_COPY);
  if(!template||template.tenantId!==s.tenantId||template.ownerApproved!==true||template.id!==sel.templateId||!ver(template.revision)||template.revision!==sel.templateRevision||
     !template.copy||Object.keys(template.copy).length!==keys.length||!keys.every(k=>typeof template.copy[k]==='string')||
     template.copy.heading!=='QUOTATION'||!text(template.businessName,240)||template.copy.brandName!==template.businessName||typeof template.termsText!=='string'||!template.termsText.trim()||
     !money(template.taxRateBasisPoints)||template.taxRateBasisPoints>10000)questions.push('Confirm the company quotation template, banking, terms and tax settings.');
  if(!Array.isArray(sel.lines)||sel.lines.length===0||sel.lines.length>QUOTATION_CUSTOM_MAX_ITEMS)questions.push('Confirm the requested items and quantities (maximum 12 per quotation).');
  if(!money(sel.discountMinor)||sel.discountConfirmed!==true)questions.push('Confirm the discount, including zero if none.');
  const items=[],pricing=[];
  if(Array.isArray(sel.lines)&&sel.lines.length<=QUOTATION_CUSTOM_MAX_ITEMS){
   for(const [index,line] of sel.lines.entries()){
    const label='Item '+(index+1);
    if(!line||!ver(line.quantity)||line.quantity>999||line.quantityConfirmed!==true){questions.push(label+': confirm a supported whole-number quantity.');continue;}
    let price,description,revision,source;
    if(line.source==='catalogue'){
     const matches=Array.isArray(e.catalogue)?e.catalogue.filter(x=>x?.id===line.productId):[];
     const product=matches.length===1?matches[0]:null;
     if(!product||product.tenantId!==s.tenantId||product.active!==true||product.currency!=='BWP'||!id(product.id)||!ver(product.revision)||product.revision!==line.priceRevision||
       !text(product.description,100)||!money(product.unitPriceMinor)||(product.unitPriceMinor===0&&product.included!==true)){
      questions.push(label+': confirm current approved catalogue price.');continue;
     }
     price=product.unitPriceMinor;description=product.description;revision=product.revision;source={kind:'catalogue',id:product.id,revision};
    }else if(line.source==='owner_confirmed'){
     // The host stores the owner's explicit pricing decision; customer text
     // or model suggestions cannot set this flag in a client request.
     if(!id(line.ownerPriceApprovalId)||line.ownerPriceConfirmed!==true||!text(line.description,100)||!money(line.unitPriceMinor)||(line.unitPriceMinor===0&&line.included!==true)){
       questions.push(label+': confirm the selling price.');continue;
     }
     price=line.unitPriceMinor;description=line.description;source={kind:'owner_confirmed',id:line.ownerPriceApprovalId};
    }else{questions.push(label+': select a catalogue product or confirm a selling price.');continue;}
    items.push({description,quantity:String(line.quantity),unitPrice:fmt(price)});
    pricing.push({...source,quantity:line.quantity,description,unitPriceMinor:price});
   }
  }
  if(questions.length)return missing(questions);
  const issueDate=businessClock(new Date(at)).date;if(!date(issueDate))fail('kiki_quote_invalid_date');
  const document={quoteNumber:'DRAFT',issueDate,customerName:customer.name,customerPhone:customer.phone,location:sel.location,discount:fmt(sel.discountMinor),items,copy:template.copy,termsText:template.termsText,taxRate:fmt(template.taxRateBasisPoints)};
  let amounts;try{amounts=validateQuotationCustomPage(document)}catch{return missing(['Confirm quotation details and totals in the existing editor.']);}
  if(amounts.totalCents<=0)return missing(['Confirm a quotation total greater than zero.']);
  const draftId='kiki_'+(await rawDigest([s.tenantId,s.ownerId,selectionId])).slice(0,64);
  const binding={scope:s,selectionId,selectionRevision:sel.revision,selectionExpiresAt:sel.expiresAt,customerId:customer.id,customerRevision:customer.revision,templateId:template.id,templateRevision:template.revision,pricing,document,draftId};
  return {state:'review_ready',reviewDigest:await rawDigest(binding),draftId,document,totalMinor:amounts.totalCents,subtotalMinor:amounts.subtotalCents,discountMinor:amounts.discountCents,taxMinor:amounts.taxCents,persisted:false,issueAuthorized:false,sendAuthorized:false};
 }
 async function prepare(p,selectionId){
  const a=await build(p,selectionId);if(a.state!=='review_ready')return a;
  const b=await build(p,selectionId);if(b.state!=='review_ready'||a.reviewDigest!==b.reviewDigest)return {state:'refresh_required',persisted:false,issueAuthorized:false,sendAuthorized:false};
  return b;
 }
 // No direct issuance. An owner UI approval binds exact prepared preview to a
 // revision-zero draft create on the existing route. Retries never overwrite.
 async function save(p,selectionId,approvalId){
  const scope=await owner(p);if(!id(approvalId))fail('kiki_quote_approval_required');
  const checkApproval=async()=>{
   const a=structuredClone(await loadApproval({...scope,selectionId,approvalId}));
   if(!a||a.tenantId!==scope.tenantId||a.ownerId!==scope.ownerId||a.selectionId!==selectionId||a.id!==approvalId||a.origin!=='owner_ui'||a.status!=='approved'||!ver(a.expiresAt)||a.expiresAt<=now()||typeof a.reviewDigest!=='string'||!/^([a-f0-9]{64})$/.test(a.reviewDigest))fail('kiki_quote_approval_required');
   return a;
  };
  const a=await checkApproval(),current=await prepare(p,selectionId);
  if(current.state!=='review_ready'||current.reviewDigest!==a.reviewDigest||!equal(a,await checkApproval()))return {state:'refresh_required',persisted:false,issueAuthorized:false,sendAuthorized:false};
  function match(r){return r?.ok===true&&r.id===current.draftId&&r.kind==='quote'&&r.status==='draft'&&r.revision===1&&r.totalMinor===current.totalMinor&&equal(r.document,current.document)}
  const existing=await readDraft(p,current.draftId);
  if(existing!==null){return {state:match(existing)?'already_saved':'held_existing_document',draftId:current.draftId,persisted:match(existing),issueAuthorized:false,sendAuthorized:false};}
  // Check again immediately before creating. Actual route enforces revision 0.
  const latest=await prepare(p,selectionId);if(latest.state!=='review_ready'||latest.reviewDigest!==current.reviewDigest||!equal(a,await checkApproval()))return {state:'refresh_required',persisted:false,issueAuthorized:false,sendAuthorized:false};
  let result=null;
  try{result=await createDraft(p,current.draftId,{revision:0,document:current.document,schedule:{}})}catch{}
  if(!match(result))result=await readDraft(p,current.draftId);
  return {state:match(result)?'draft_saved':'unconfirmed_or_conflict',draftId:current.draftId,persisted:match(result),issueAuthorized:false,sendAuthorized:false};
 }
 return {prepare,save};
}
