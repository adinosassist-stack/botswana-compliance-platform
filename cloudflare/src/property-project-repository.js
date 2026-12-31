import {appendSealedAuditEvent} from './audit-lineage-writer.js';
import {validatePropertyQuoteLink} from './property-commercial-link.js';
import {derivePropertyProjectIdentity} from './property-project-identity.js';
import {validatePropertySchedule} from './property-schedule-validation.js';
import {validateSiteDiary} from './property-site-validation.js';
import {normalizePropertyEstimate,assertEstimateQuoteParity} from './property-estimate-revision.js';

const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(v);
const eligibleOwner="EXISTS(SELECT 1 FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active') AND NOT EXISTS(SELECT 1 FROM deletion_requests WHERE tenant_id=? AND status IN ('approved','processing','failed','blocked'))";
const quoteFields='tenant_id,id,kind,status,revision,total_minor,document_json,schedule_json,number';
async function digestQuote(q){
 const bytes=new TextEncoder().encode(JSON.stringify(['property-quote-v1',q.tenant_id,q.id,q.revision,q.total_minor,q.number,q.document_json,q.schedule_json]));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
// Internal, default-off repository. Only a verified owner session may construct it.
// Evidence reference is recorded as owner attestation, not proof of a verified signature.
export function createPropertyProjectRepository(env,auth){
 if(env?.PROPERTY_PROJECTS_ENABLED!=='true'||env?.QUOTATION_COMMERCIAL_ENABLED!=='true'||!env?.DB||!env?.AUDIT_INTEGRITY_SECRET)throw Error('property_storage_unavailable');
 if(auth?.role!=='owner'||!id(auth.tenant_id)||!id(auth.user_id))throw Error('forbidden');
 const db=env.DB,tenant=auth.tenant_id,actor=auth.user_id;
 const scope=[tenant,actor,tenant];
 const first=(sql,...args)=>db.prepare(sql).bind(...args).first();
 async function owner(){
  if(!(await first('SELECT 1 AS ok WHERE '+eligibleOwner,...scope))?.ok)throw Error('forbidden');
 }
 function check(t){if(t!==tenant)throw Error('forbidden')}
 async function readQuote(t,q){
  check(t);await owner();return first('SELECT '+quoteFields+' FROM quotation_commercial_documents WHERE tenant_id=? AND id=?',tenant,q);
 }
 async function readAcceptance(t,q,r){
  check(t);await owner();return first('SELECT * FROM property_proposal_decisions WHERE tenant_id=? AND quote_id=? AND quote_revision=?',tenant,q,r);
 }
 const readProject=(q,r)=>first('SELECT id,quote_id,quote_revision,total_minor,status,revision FROM property_projects WHERE tenant_id=? AND quote_id=? AND quote_revision=? AND '+eligibleOwner,tenant,q,r,...scope);
 async function recordAcceptance(reference,evidenceRef){
  if(!id(evidenceRef))throw Error('invalid_evidence_reference');
  const ref={tenantId:tenant,quoteId:reference?.quoteId,revision:reference?.revision,totalMinor:reference?.totalMinor};
  const q=await readQuote(tenant,ref.quoteId);validatePropertyQuoteLink(ref,q);
  const digest=await digestQuote(q);
  const mutation=db.prepare(`INSERT INTO property_proposal_decisions(tenant_id,quote_id,quote_revision,total_minor,quote_digest,status,evidence_ref,confirmed_by)
   SELECT tenant_id,id,revision,total_minor,?,'accepted',?,? FROM quotation_commercial_documents
   WHERE tenant_id=? AND id=? AND kind='quote' AND status='issued' AND revision=? AND total_minor=? AND number=? AND document_json=? AND schedule_json=? AND ${eligibleOwner}
   ON CONFLICT(tenant_id,quote_id,quote_revision) DO NOTHING`).bind(digest,evidenceRef,actor,tenant,q.id,q.revision,q.total_minor,q.number,q.document_json,q.schedule_json,...scope);
  await appendSealedAuditEvent(env,{tenantId:tenant,actorUserId:actor,eventType:'PROPERTY_QUOTE_ACCEPTANCE_RECORDED',entityType:'quotation',entityId:q.id,eventData:{quoteRevision:q.revision,totalMinor:q.total_minor,quoteDigest:digest,evidenceRef,attestation:'owner_recorded'},mutation});
  const decided=await readAcceptance(tenant,q.id,q.revision);
  if(!decided||decided.quote_digest!==digest||decided.total_minor!==q.total_minor||decided.evidence_ref!==evidenceRef)throw Error('acceptance_conflict');
  return {quoteId:q.id,quoteRevision:q.revision,totalMinor:q.total_minor,status:'accepted',attestation:'owner_recorded'};
 }
 async function createWithAuditAtomically(ref){
  check(ref.tenantId);if(ref.actorId!==actor)throw Error('forbidden');
  const q=await readQuote(tenant,ref.quoteId),a=await readAcceptance(tenant,ref.quoteId,ref.revision);
  const projectId=await derivePropertyProjectIdentity(ref,q,a),digest=await digestQuote(q);
  if(projectId!==ref.projectId||a.quote_digest!==digest)throw Error('quote_snapshot_conflict');
  const mutation=db.prepare(`INSERT INTO property_projects(tenant_id,id,quote_id,quote_revision,total_minor,created_by)
   SELECT q.tenant_id,?,q.id,q.revision,q.total_minor,? FROM quotation_commercial_documents q JOIN property_proposal_decisions a
    ON a.tenant_id=q.tenant_id AND a.quote_id=q.id AND a.quote_revision=q.revision AND a.total_minor=q.total_minor
   WHERE q.tenant_id=? AND q.id=? AND q.kind='quote' AND q.status='issued' AND q.revision=? AND q.total_minor=?
     AND q.number=? AND q.document_json=? AND q.schedule_json=? AND a.status='accepted' AND a.quote_digest=? AND ${eligibleOwner}
   ON CONFLICT(tenant_id,quote_id,quote_revision) DO NOTHING`).bind(projectId,actor,tenant,q.id,q.revision,q.total_minor,q.number,q.document_json,q.schedule_json,digest,...scope);
  await appendSealedAuditEvent(env,{tenantId:tenant,actorUserId:actor,eventType:'PROPERTY_PROJECT_CREATED',entityType:'property_project',entityId:projectId,eventData:{quoteId:q.id,quoteRevision:q.revision,totalMinor:q.total_minor,quoteDigest:digest},mutation});
  const project=await readProject(q.id,q.revision);
  if(!project||project.id!==projectId||project.total_minor!==q.total_minor)throw Error('project_conflict');
  return project;
 }
 async function listProjects(after=''){
  if(after!==''&&!id(after))throw Error('invalid_cursor');
  await owner();
  const rows=await db.prepare('SELECT id,quote_id,quote_revision,total_minor,status,revision FROM property_projects WHERE tenant_id=? AND id>? AND '+eligibleOwner+' ORDER BY id LIMIT 51').bind(tenant,after,...scope).all();
  const items=rows.results.slice(0,50);
  return {items,nextCursor:rows.results.length>50?items.at(-1).id:null};
 }
 const rev=v=>Number.isSafeInteger(v)&&v>=0&&v<2147483647;
 const digestText=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');
 const operational=['planned','active','on_hold'];
 async function projectById(projectId){
  if(!id(projectId))throw Error('invalid_project_id');
  await owner();
  const p=await first('SELECT id,status,revision FROM property_projects WHERE tenant_id=? AND id=? AND '+eligibleOwner,tenant,projectId,...scope);
  if(!p)throw Error('project_not_found');
  return p;
 }
 const scheduleAt=(projectId,revision)=>first('SELECT revision,project_revision,tasks_json,content_digest FROM property_project_schedule_revisions WHERE tenant_id=? AND project_id=? AND revision=? AND '+eligibleOwner,tenant,projectId,revision,...scope);
 const latestSchedule=projectId=>first('SELECT revision,project_revision,tasks_json,content_digest FROM property_project_schedule_revisions WHERE tenant_id=? AND project_id=? AND '+eligibleOwner+' ORDER BY revision DESC LIMIT 1',tenant,projectId,...scope);
 const scheduleResponse=r=>r?{revision:r.revision,projectRevision:r.project_revision,tasks:JSON.parse(r.tasks_json)}:{revision:0,projectRevision:null,tasks:[]};
 async function readSchedule(projectId){const p=await projectById(projectId);return {project:p,schedule:scheduleResponse(await latestSchedule(projectId))};}
 async function saveSchedule(projectId,input){
  const {revision,projectRevision,tasks}=input;
  if(!rev(revision)||!rev(projectRevision)||projectRevision<1||!Array.isArray(tasks)||tasks.length>100)throw Error('invalid_schedule');
  let normalized;
  try{
   normalized=tasks.map(t=>{
    if(!t||typeof t!=='object'||Object.keys(t).length!==5||!['id','title','start','end','dependencies'].every(k=>Object.hasOwn(t,k))||!id(t.id)||typeof t.title!=='string'||!t.title.trim()||t.title.length>160||!Array.isArray(t.dependencies)||!t.dependencies.every(id))throw Error('invalid task');
    return {id:t.id,title:t.title.trim(),start:t.start,end:t.end,dependencies:[...t.dependencies]};
   });
   if(normalized.length!==tasks.length)throw Error('invalid schedule');
   validatePropertySchedule(normalized);
  }catch{throw Error('invalid_schedule')}
  const p=await projectById(projectId),next=revision+1,content=JSON.stringify(normalized),digest=await digestText(['property-schedule-v1',projectId,projectRevision,next,normalized]);
  if(p.revision!==projectRevision||!operational.includes(p.status))throw Error('project_revision_conflict');
  const prior=await scheduleAt(projectId,next);
  if(prior){if(prior.content_digest!==digest||(await latestSchedule(projectId))?.revision!==next)throw Error('schedule_revision_conflict');return scheduleResponse(prior)}
  const mutation=db.prepare(`INSERT INTO property_project_schedule_revisions(tenant_id,project_id,revision,project_revision,tasks_json,content_digest,created_by)
   SELECT tenant_id,id,?,revision,?,?,? FROM property_projects WHERE tenant_id=? AND id=? AND revision=? AND status IN ('planned','active','on_hold')
   AND COALESCE((SELECT MAX(revision) FROM property_project_schedule_revisions WHERE tenant_id=? AND project_id=?),0)=? AND ${eligibleOwner}
   ON CONFLICT(tenant_id,project_id,revision) DO NOTHING`).bind(next,content,digest,actor,tenant,projectId,projectRevision,tenant,projectId,revision,...scope);
  await appendSealedAuditEvent(env,{tenantId:tenant,actorUserId:actor,eventType:'PROPERTY_SCHEDULE_SAVED',entityType:'property_project',entityId:projectId,eventData:{revision:next,projectRevision,taskCount:normalized.length,contentDigest:digest},mutation});
  const written=await scheduleAt(projectId,next);if(!written||written.content_digest!==digest)throw Error('schedule_revision_conflict');
  return scheduleResponse(written);
 }
 async function transitionProject(projectId,{revision,status,reason}){
  if(!rev(revision)||revision<1||!['active','on_hold'].includes(status)||typeof reason!=='string'||!reason.trim()||reason.length>400)throw Error('invalid_project_transition');
  const p=await projectById(projectId);
  const allowed={planned:['active'],active:['on_hold'],on_hold:['active']};
  if(p.revision!==revision)throw Error('project_revision_conflict');
  if(!allowed[p.status]?.includes(status))throw Error('invalid_project_transition');
  const mutation=db.prepare(`UPDATE property_projects SET status=?,revision=revision+1 WHERE tenant_id=? AND id=? AND revision=? AND status=? AND ${eligibleOwner}`).bind(status,tenant,projectId,revision,p.status,...scope);
  const result=await appendSealedAuditEvent(env,{tenantId:tenant,actorUserId:actor,eventType:'PROPERTY_PROJECT_STATUS_CHANGED',entityType:'property_project',entityId:projectId,eventData:{from:p.status,to:status,revision:revision+1,reason:reason.trim()},mutation});
  if(result.applied===false)throw Error('project_revision_conflict');
  return {id:projectId,status,revision:revision+1};
 }
 async function diaryEntry(projectId,entryId){
  return first('SELECT id,diary_date,progress,notes,content_digest FROM property_project_diary_entries WHERE tenant_id=? AND project_id=? AND id=? AND '+eligibleOwner,tenant,projectId,entryId,...scope);
 }
 const diaryResponse=r=>({id:r.id,date:r.diary_date,progress:r.progress,notes:r.notes});
 async function addDiary(projectId,{entryId,projectRevision,date,progress,notes}){
  if(!id(entryId)||!rev(projectRevision)||projectRevision<1)throw Error('invalid_diary');
  let d;try{d=validateSiteDiary({projectId,date,progress,notes})}catch{throw Error('invalid_diary')}
  const p=await projectById(projectId),digest=await digestText(['property-diary-v1',projectId,entryId,d.date,d.progress,d.notes]);
  const prior=await diaryEntry(projectId,entryId);
  if(prior){if(prior.content_digest!==digest)throw Error('diary_conflict');return diaryResponse(prior)}
  if(p.revision!==projectRevision||!['active','on_hold'].includes(p.status))throw Error('project_revision_conflict');
  const mutation=db.prepare(`INSERT INTO property_project_diary_entries(tenant_id,project_id,id,diary_date,progress,notes,content_digest,created_by)
   SELECT tenant_id,id,?,?,?,?,?,? FROM property_projects WHERE tenant_id=? AND id=? AND revision=? AND status IN ('active','on_hold') AND ${eligibleOwner}
   ON CONFLICT(tenant_id,project_id,id) DO NOTHING`).bind(entryId,d.date,d.progress,d.notes,digest,actor,tenant,projectId,projectRevision,...scope);
  await appendSealedAuditEvent(env,{tenantId:tenant,actorUserId:actor,eventType:'PROPERTY_SITE_DIARY_ADDED',entityType:'property_project',entityId:projectId,eventData:{entryId,date:d.date,progress:d.progress,contentDigest:digest},mutation});
  const written=await diaryEntry(projectId,entryId);if(!written||written.content_digest!==digest)throw Error('diary_conflict');return diaryResponse(written);
 }
 async function listDiary(projectId,after=''){
  if(after!==''&&!id(after))throw Error('invalid_cursor');
  const p=await projectById(projectId);
  const rows=await db.prepare('SELECT id,diary_date,progress,notes FROM property_project_diary_entries WHERE tenant_id=? AND project_id=? AND id>? AND '+eligibleOwner+' ORDER BY id LIMIT 51').bind(tenant,projectId,after,...scope).all();
  return {project:p,items:rows.results.slice(0,50).map(diaryResponse),nextCursor:rows.results.length>50?rows.results[49].id:null};
 }
 const estimateAt=(estimateId,revision)=>first('SELECT estimate_id,revision,content_json,total_minor,content_digest FROM property_estimate_revisions WHERE tenant_id=? AND estimate_id=? AND revision=? AND '+eligibleOwner,tenant,estimateId,revision,...scope);
 const latestEstimate=estimateId=>first('SELECT estimate_id,revision,content_json,total_minor,content_digest FROM property_estimate_revisions WHERE tenant_id=? AND estimate_id=? AND '+eligibleOwner+' ORDER BY revision DESC LIMIT 1',tenant,estimateId,...scope);
 const estimateResponse=r=>({estimateId:r.estimate_id,revision:r.revision,...JSON.parse(r.content_json)});
 async function readEstimate(estimateId,revision=null){
  if(!id(estimateId)||revision!==null&&(!rev(revision)||revision<1))throw Error('invalid_estimate');
  await owner();const row=revision===null?await latestEstimate(estimateId):await estimateAt(estimateId,revision);
  if(!row)throw Error('estimate_not_found');return estimateResponse(row);
 }
 async function listEstimates(after=''){
  if(after!==''&&!id(after))throw Error('invalid_cursor');await owner();
  const rows=await db.prepare(`SELECT e.estimate_id,e.revision,e.total_minor,json_extract(e.content_json,'$.name') AS name
   FROM property_estimate_revisions e WHERE e.tenant_id=? AND e.estimate_id>? AND e.revision=(SELECT MAX(r.revision) FROM property_estimate_revisions r WHERE r.tenant_id=e.tenant_id AND r.estimate_id=e.estimate_id)
   AND ${eligibleOwner} ORDER BY e.estimate_id LIMIT 51`).bind(tenant,after,...scope).all();
  return {items:rows.results.slice(0,50),nextCursor:rows.results.length>50?rows.results[49].estimate_id:null};
 }
 async function saveEstimate(estimateId,revision,input){
  if(!id(estimateId)||!rev(revision))throw Error('invalid_estimate');
  const normalized=normalizePropertyEstimate(input),next=revision+1,digest=await digestText(['property-estimate-v1',estimateId,next,normalized]);
  await owner();
  const prior=await estimateAt(estimateId,next);
  if(prior){if(prior.content_digest!==digest||(await latestEstimate(estimateId))?.revision!==next)throw Error('estimate_revision_conflict');return estimateResponse(prior)}
  const mutation=db.prepare(`INSERT INTO property_estimate_revisions(tenant_id,estimate_id,revision,content_json,total_minor,content_digest,created_by)
   SELECT ?,?,?,?,?,?,? WHERE COALESCE((SELECT MAX(revision) FROM property_estimate_revisions WHERE tenant_id=? AND estimate_id=?),0)=? AND ${eligibleOwner}
   ON CONFLICT(tenant_id,estimate_id,revision) DO NOTHING`).bind(tenant,estimateId,next,JSON.stringify(normalized),normalized.totalMinor,digest,actor,tenant,estimateId,revision,...scope);
  await appendSealedAuditEvent(env,{tenantId:tenant,actorUserId:actor,eventType:'PROPERTY_ESTIMATE_REVISION_SAVED',entityType:'property_estimate',entityId:estimateId,eventData:{revision:next,totalMinor:normalized.totalMinor,contentDigest:digest},mutation});
  const written=await estimateAt(estimateId,next);if(!written||written.content_digest!==digest)throw Error('estimate_revision_conflict');return estimateResponse(written);
 }
 const readEstimateLink=(estimateId,revision)=>first('SELECT estimate_id,estimate_revision,quote_id,quote_revision,quote_digest FROM property_estimate_quote_links WHERE tenant_id=? AND estimate_id=? AND estimate_revision=? AND '+eligibleOwner,tenant,estimateId,revision,...scope);
 async function linkEstimate(estimateId,{revision,quoteId,quoteRevision,totalMinor}){
  if(!id(estimateId)||!rev(revision)||revision<1)throw Error('invalid_estimate');
  await owner();
  const e=await latestEstimate(estimateId);if(!e)throw Error('estimate_not_found');if(e.revision!==revision)throw Error('estimate_revision_conflict');
  const q=await readQuote(tenant,quoteId);validatePropertyQuoteLink({tenantId:tenant,quoteId,revision:quoteRevision,totalMinor},q);
  if(e.total_minor!==q.total_minor)throw Error('estimate_quote_mismatch');
  let document;try{document=JSON.parse(q.document_json)}catch{throw Error('estimate_quote_mismatch')}
  assertEstimateQuoteParity(JSON.parse(e.content_json),document);
  const digest=await digestQuote(q);
  const mutation=db.prepare(`INSERT INTO property_estimate_quote_links(tenant_id,estimate_id,estimate_revision,quote_id,quote_revision,quote_digest,created_by)
   SELECT e.tenant_id,e.estimate_id,e.revision,q.id,q.revision,?,? FROM property_estimate_revisions e JOIN quotation_commercial_documents q ON e.tenant_id=q.tenant_id
   WHERE e.tenant_id=? AND e.estimate_id=? AND e.revision=? AND e.content_digest=? AND e.revision=(SELECT MAX(r.revision) FROM property_estimate_revisions r WHERE r.tenant_id=e.tenant_id AND r.estimate_id=e.estimate_id)
    AND q.id=? AND q.kind='quote' AND q.status='issued' AND q.revision=? AND q.total_minor=e.total_minor AND q.number=? AND q.document_json=? AND q.schedule_json=? AND ${eligibleOwner}
   ON CONFLICT DO NOTHING`).bind(digest,actor,tenant,estimateId,revision,e.content_digest,q.id,q.revision,q.number,q.document_json,q.schedule_json,...scope);
  await appendSealedAuditEvent(env,{tenantId:tenant,actorUserId:actor,eventType:'PROPERTY_ESTIMATE_QUOTE_LINKED',entityType:'property_estimate',entityId:estimateId,eventData:{revision,quoteId,quoteRevision,quoteDigest:digest},mutation});
  const link=await readEstimateLink(estimateId,revision);if(!link||link.quote_id!==quoteId||link.quote_revision!==quoteRevision||link.quote_digest!==digest)throw Error('estimate_link_conflict');
  return {estimateId,revision,quoteId,quoteRevision,totalMinor,status:'linked_not_accepted'};
 }
 return Object.freeze({readQuote,readAcceptance,recordAcceptance,createWithAuditAtomically,listProjects,readSchedule,saveSchedule,transitionProject,addDiary,listDiary,readEstimate,listEstimates,saveEstimate,linkEstimate});
}
