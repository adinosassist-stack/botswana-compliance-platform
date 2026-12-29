import {appendSealedAuditEvent} from './audit-lineage-writer.js';
import {validatePropertyQuoteLink} from './property-commercial-link.js';
import {derivePropertyProjectIdentity} from './property-project-identity.js';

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
 return Object.freeze({readQuote,readAcceptance,recordAcceptance,createWithAuditAtomically,listProjects});
}
