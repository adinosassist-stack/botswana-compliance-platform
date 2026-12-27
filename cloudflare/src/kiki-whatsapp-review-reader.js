// Private-pilot read-only inbox projection from verified inbound metadata.
// No provider calls, bodies, direct replies or guessed customer identity.
const MAX=10, WINDOW=24*60*60*1000;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const account=x=>typeof x==='string'&&/^[0-9]{5,32}$/.test(x);
const mid=x=>typeof x==='string'&&/^wamid\.[A-Za-z0-9_.:=+/-]{1,250}$/.test(x);
const valid=(b,scope,now)=>b?.enabled===true&&b.isolatedTestAccount===true&&b.pilot==='lovely-tombstones'&&b.channel==='whatsapp'&&b.tenantId===scope.tenantId&&b.ownerId===scope.ownerId&&id(b.connectionId)&&account(b.providerAccountId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>0&&Number.isSafeInteger(b.pilotStartedAt)&&b.pilotStartedAt<=now;
const fp=b=>JSON.stringify([b.tenantId,b.ownerId,b.connectionId,b.connectionRevision,b.providerAccountId,b.pilotStartedAt]);
const QUERY=`WITH eligible AS (
 SELECT b.*,cc.contact_hash FROM kiki_whatsapp_inbound b
 JOIN kiki_pilot_connection_state c ON c.tenant_id=b.tenant_id AND c.id=b.connection_id AND c.revision=b.connection_revision AND c.owner_id=b.owner_id AND c.provider_account_id=b.provider_account_id
 JOIN customer_contacts cc ON cc.tenant_id=b.tenant_id AND cc.id=b.contact_id AND cc.customer_id=b.customer_id AND cc.channel='whatsapp'
 JOIN finance_customers fc ON fc.tenant_id=cc.tenant_id AND fc.id=cc.customer_id
 WHERE b.tenant_id=? AND b.owner_id=? AND b.connection_id=? AND b.connection_revision=? AND b.provider_account_id=?
 AND b.received_at>=? AND b.received_at<=? AND c.channel='whatsapp' AND c.enabled=1 AND c.isolated_test_account=1 AND c.expires_at>?
 AND cc.status='active' AND cc.consent_status='opted_in' AND fc.status='active'
 AND (SELECT COUNT(*) FROM customer_contacts same JOIN finance_customers sc ON sc.tenant_id=same.tenant_id AND sc.id=same.customer_id WHERE same.tenant_id=cc.tenant_id AND same.channel='whatsapp' AND same.contact_hash=cc.contact_hash AND same.status='active' AND sc.status='active')=1
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=b.tenant_id AND m.user_id=b.owner_id AND m.role='owner' AND m.status='active')
), newest AS (
 SELECT e.* FROM eligible e
 WHERE NOT EXISTS(SELECT 1 FROM eligible n WHERE n.contact_id=e.contact_id AND n.received_at>e.received_at)
 AND (SELECT COUNT(*) FROM eligible n WHERE n.contact_id=e.contact_id AND n.received_at=e.received_at)=1
), review AS (
 SELECT n.*,
 CASE WHEN EXISTS(SELECT 1 FROM kiki_reply_send_claims s JOIN kiki_reply_authorizations a ON a.tenant_id=s.tenant_id AND a.id=s.authorization_id
 WHERE s.tenant_id=n.tenant_id AND s.owner_id=n.owner_id AND s.channel='whatsapp' AND s.connection_id=n.connection_id AND s.provider_account_id=n.provider_account_id AND a.contact_id=n.contact_id
 AND (s.inbound_message_id=n.provider_message_id OR s.claimed_at>=n.received_at))
 THEN 'prior_claim_review' ELSE 'recent_inbound_review' END AS review_state
 FROM newest n
)
SELECT contact_id,customer_id,provider_message_id,received_at,media_kind,review_state FROM review
ORDER BY received_at ASC,provider_message_id ASC LIMIT ?`;
export function createKikiWhatsappReviewReader({db,loadBinding,now=Date.now,privatePilotEnabled=false}={}){
 if(typeof db?.prepare!=='function'||typeof loadBinding!=='function')throw Error('kiki_whatsapp_review_configuration_required');
 const first=(q,...a)=>db.prepare(q).bind(...a).first();
 async function member(s){return (await first("SELECT 1 AS active FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'",s.tenantId,s.ownerId))?.active===1;}
 return async function review(principal,{limit=MAX}={}){
  if(privatePilotEnabled!==true)return {state:'disabled',items:[],sendAuthorized:false};
  if(principal?.role!=='owner'||!id(principal.tenantId)||!id(principal.id)||!Number.isSafeInteger(limit)||limit<1||limit>MAX)throw Error('kiki_whatsapp_review_owner_required');
  const scope={tenantId:principal.tenantId,ownerId:principal.id},at=now();
  if(!Number.isSafeInteger(at)||!await member(scope))throw Error('kiki_whatsapp_review_owner_required');
  const binding=structuredClone(await loadBinding(scope));
  if(!valid(binding,scope,at))return {state:'not_connected',items:[],sendAuthorized:false};
  const result=await db.prepare(QUERY).bind(scope.tenantId,scope.ownerId,binding.connectionId,binding.connectionRevision,binding.providerAccountId,Math.max(binding.pilotStartedAt,at-WINDOW),at,at,limit+1).all();
  const rows=result.results??[];
  if(!Array.isArray(rows)||rows.length>limit+1)throw Error('whatsapp_review_invalid_source');
  const after=await loadBinding(scope),checked=now();
  if(!valid(after,scope,checked)||fp(after)!==fp(binding)||!await member(scope))throw Error('kiki_whatsapp_review_scope_changed');
  const items=rows.slice(0,limit).filter(r=>id(r.contact_id)&&id(r.customer_id)&&mid(r.provider_message_id)&&Number.isSafeInteger(r.received_at)&&r.received_at>=Math.max(binding.pilotStartedAt,checked-WINDOW)&&r.received_at<=checked&&['prior_claim_review','recent_inbound_review'].includes(r.review_state))
   .map(r=>({contactId:r.contact_id,customerId:r.customer_id,messageId:r.provider_message_id,receivedAt:r.received_at,status:r.review_state,nativeReplyVerified:false,sendAuthorized:false}));
  return {state:'review_only',items,moreAvailable:rows.length>limit,sendAuthorized:false};
 };
}
