import {reportAttachmentPrefix} from './report-attachments-entry.js';
import {normalizeDailyReport} from '../../public/js/employee-daily-report-model.mjs';

// Existing work report evidence only. No new receipt capture, upload, storage,
// public URL, raw attachment reads, external OCR, or Finance mutation.
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const revision=(x,min)=>Number.isSafeInteger(x)&&x>=min;
const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'};
const SHA=/^[a-f0-9]{64}$/;
const MAX_MANIFEST=64*1024;
const safe=(state,details={})=>({state,...details,attachmentContentRead:false,paymentConfirmed:false,postedToFinance:false,allocationAuthorized:false,externalSendAuthorized:false});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const safeText=x=>typeof x==='string'&&x.length>0&&x.length<=160&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(x);
async function readSmallManifest(object){
 if(!object?.etag||!Number.isSafeInteger(object.size)||object.size<1||object.size>MAX_MANIFEST||!object.body?.getReader)throw Error('attachment_manifest_unavailable');
 const reader=object.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let size=0,value='';
 try{for(;;){const {done,value:chunk}=await reader.read();if(done)break;size+=chunk.byteLength;if(size>MAX_MANIFEST||size>object.size)throw Error('attachment_manifest_unavailable');value+=decoder.decode(chunk,{stream:true});}
 if(size!==object.size)throw Error('attachment_manifest_unavailable');value+=decoder.decode();return JSON.parse(value);
 }finally{try{await reader.cancel()}catch{}reader.releaseLock();}
}
export function createKikiEmployeeAttachmentReview({env,loadOwnerSelection,privatePilotEnabled=false,now=Date.now}={}){
 if(!env?.DB||!env?.EVIDENCE||typeof loadOwnerSelection!=='function')throw Error('attachment_review_configuration_required');
 const first=(q,...a)=>env.DB.prepare(q).bind(...a).first();
 async function authority(p){
  if(privatePilotEnabled!==true||env.THEBE_EMPLOYEE_CASH_ENABLED!=='true'||env.THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED!=='true'||p?.role!=='owner'||!identifier(p.id)||!identifier(p.tenantId))throw Error('attachment_review_owner_required');
  if((await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",p.tenantId,p.id))?.active!==1)throw Error('attachment_review_owner_required');
  if(await first("SELECT id FROM deletion_requests WHERE tenant_id=? AND status IN ('approved','processing','failed','blocked') LIMIT 1",p.tenantId))throw Error('attachment_review_unavailable');
  return {tenantId:p.tenantId,ownerId:p.id};
 }
 function validSelection(s,scope,selectionId){
  return s&&s.tenantId===scope.tenantId&&s.ownerId===scope.ownerId&&s.id===selectionId&&s.ownerSelected===true&&identifier(s.workReportId)&&identifier(s.cashReportId)&&identifier(s.entryId)&&typeof s.attachmentId==='string'&&/^[a-f0-9]{24}$/.test(s.attachmentId)&&revision(s.workRevision,0)&&revision(s.cashRevision,1)&&Number.isSafeInteger(s.expiresAt)&&s.expiresAt>now();
 }
 async function source(scope,s){
  const work=await first('SELECT id,tenant_id,employee_id,location_id,report_date,revision_count,updated_at FROM daily_employee_reports WHERE tenant_id=? AND id=?',scope.tenantId,s.workReportId);
  const cash=await first('SELECT id,tenant_id,employee_id,location_id,report_date,revision,status,payload_json,counted_minor FROM employee_daily_cash_reports WHERE tenant_id=? AND id=?',scope.tenantId,s.cashReportId);
  if(!work||!cash||work.tenant_id!==scope.tenantId||cash.tenant_id!==scope.tenantId||work.revision_count!==s.workRevision||cash.revision!==s.cashRevision||
   work.employee_id!==cash.employee_id||work.location_id!==cash.location_id||work.report_date!==cash.report_date)return null;
  const payload=normalizeDailyReport(JSON.parse(cash.payload_json));
  if(payload.reportDate!==cash.report_date||payload.locationId!==cash.location_id||payload.countedMinor!==cash.counted_minor)throw Error('attachment_report_integrity');
  const entry=payload.entries.find(x=>x.id===s.entryId);return {work,cash,entry};
 }
 async function manifest(reportId){
  const prefix=await reportAttachmentPrefix(reportId);
  const object=await env.EVIDENCE.get(prefix+'manifest.json');
  if(!object)return {state:'attachment_missing'};
  const data=await readSmallManifest(object);
  if(data?.deleted===true)return {state:'attachment_missing'};
  if(data?.inflight)return {state:'attachment_refresh_required'};
  if(data?.version!==1||!Array.isArray(data.attachments)||data.attachments.length>12)throw Error('attachment_manifest_invalid');
  let total=0;const seen=new Set();
  for(const item of data.attachments){
   if(!item||typeof item.sha256!=='string'||!SHA.test(item.sha256)||item.id!==item.sha256.slice(0,24)||seen.has(item.id)||!Object.hasOwn(ext,item.type)||!Number.isSafeInteger(item.size)||item.size<1||item.size>3*1024*1024||!safeText(item.name)||typeof item.key!=='string'||!item.key.startsWith(prefix))throw Error('attachment_manifest_invalid');
   const suffix=item.key.slice(prefix.length),parts=suffix.split('/');
   if(parts.length!==2||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parts[0]))||parts[1]!==item.id+'.'+ext[item.type])throw Error('attachment_manifest_invalid');
   total+=item.size;seen.add(item.id);
  }
  if(total>24*1024*1024)throw Error('attachment_manifest_invalid');
  return {state:'ready',etag:object.etag,attachments:data.attachments};
 }
 async function reviewAttachment(p,selectionId){
  const scope=await authority(p);
  if(!identifier(selectionId))throw Error('attachment_selection_required');
  const s=structuredClone(await loadOwnerSelection({...scope,selectionId}));
  if(!validSelection(s,scope,selectionId))throw Error('attachment_selection_required');
  const records=await source(scope,s);
  if(!records)return safe('attachment_refresh_required');
  if(!records.entry)return safe('receipt_not_found');
  let m;
  try{m=await manifest(s.workReportId)}catch{return safe('attachment_metadata_unavailable');}
  if(m.state!=='ready')return safe(m.state);
  const item=m.attachments.find(x=>x.id===s.attachmentId);
  if(!item)return safe('attachment_missing');
  // HEAD only verifies the existing object is present and still matches metadata.
  // Upload magic validation is not an independent malware/analysis attestation.
  if(typeof env.EVIDENCE.head!=='function')return safe('attachment_metadata_unavailable');
  const head=await env.EVIDENCE.head(item.key);
  if(!head||head.size!==item.size||head.httpMetadata?.contentType!==item.type||head.customMetadata?.sha256!==item.sha256||!head.etag)return safe('attachment_metadata_unavailable');
  await authority(p);
  const current=await source(scope,s),fresh=await manifest(s.workReportId),selection=await loadOwnerSelection({...scope,selectionId});
  if(!current||!same(current,records)||fresh.state!=='ready'||fresh.etag!==m.etag||!same(fresh.attachments,m.attachments)||!same(s,selection)||!validSelection(selection,scope,selectionId))return safe('attachment_refresh_required');
  const secondHead=await env.EVIDENCE.head(item.key);
  if(!secondHead||secondHead.etag!==head.etag||secondHead.size!==item.size||secondHead.httpMetadata?.contentType!==item.type||secondHead.customMetadata?.sha256!==item.sha256)return safe('attachment_refresh_required');
  await authority(p);
  return safe('attachment_review_required',{workReportId:s.workReportId,cashReportId:s.cashReportId,reportDate:records.work.report_date,entryId:records.entry.id,recordedAmountMinor:records.entry.amountMinor,attachment:{id:item.id,type:item.type,size:item.size},analysisState:'not_qualified',message:'Existing attachment is available for owner review through Employee Reporting. Content has not been analysed or verified as payment evidence.'});
 }
 return {reviewAttachment};
}
