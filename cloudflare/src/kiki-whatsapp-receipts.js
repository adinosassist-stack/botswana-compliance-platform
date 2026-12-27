// Unmounted private-pilot source candidate; verifies raw signed Meta notifications.
// No sender capability, network default, credentials, public route or migration.
const MAX_BYTES=65536, MAX_EVENTS=32, MAX_AGE=7*86400000, FUTURE_TOLERANCE=120000;
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const account=x=>typeof x==='string'&&/^[0-9]{5,32}$/.test(x);
const message=x=>typeof x==='string'&&/^wamid\.[A-Za-z0-9_.:=+/-]{1,250}$/.test(x);
const phone=x=>typeof x==='string'&&/^[1-9][0-9]{7,14}$/.test(x);
const statuses=new Set(['sent','delivered','read','failed']);
const hex=a=>Array.from(new Uint8Array(a),x=>x.toString(16).padStart(2,'0')).join('');
const sha=async v=>hex(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(v))));
const signature=x=>typeof x==='string'&&/^sha256=[a-f0-9]{64}$/.test(x)?new Uint8Array(x.slice(7).match(/../g).map(v=>parseInt(v,16))):null;
const time=(x,now)=>{if(typeof x!=='string'||!/^\d{10}$/.test(x))return null;const n=Number(x)*1000;return n<=now+FUTURE_TOLERANCE&&n>=now-MAX_AGE?n:null;};
function validBinding(b){return b?.enabled===true&&b.isolatedTestAccount===true&&b.channel==='whatsapp'&&b.pilot==='lovely-tombstones'&&id(b.tenantId)&&id(b.ownerId)&&id(b.connectionId)&&account(b.providerAccountId)&&account(b.wabaId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>0;}
const bindingKey=b=>JSON.stringify([b.tenantId,b.ownerId,b.connectionId,b.connectionRevision,b.providerAccountId,b.wabaId]);
const INSERT=`INSERT INTO kiki_whatsapp_receipts(tenant_id,owner_id,claim_id,provider_account_id,provider_message_id,event_key,status,event_at,recorded_at)
SELECT s.tenant_id,s.owner_id,s.id,s.provider_account_id,s.provider_message_id,?,?,?,?
FROM kiki_reply_send_claims s JOIN kiki_reply_authorizations a ON a.tenant_id=s.tenant_id AND a.id=s.authorization_id AND a.owner_id=s.owner_id
JOIN kiki_pilot_connection_state c ON c.tenant_id=s.tenant_id AND c.id=s.connection_id AND c.owner_id=s.owner_id AND c.channel=s.channel AND c.provider_account_id=s.provider_account_id AND c.revision=a.connection_revision
JOIN customer_contacts cc ON cc.tenant_id=a.tenant_id AND cc.id=a.contact_id AND cc.customer_id=a.customer_id AND cc.channel='whatsapp' AND cc.contact_hash=a.contact_hash
JOIN finance_customers fc ON fc.tenant_id=a.tenant_id AND fc.id=a.customer_id
WHERE s.tenant_id=? AND s.owner_id=? AND s.connection_id=? AND s.provider_account_id=? AND c.revision=? AND s.channel='whatsapp' AND s.provider_message_id=? AND s.state='provider_accepted' AND s.dispatch_started_at<=?+1000
AND c.enabled=1 AND c.isolated_test_account=1 AND c.expires_at>? AND a.status='approved' AND a.contact_hash=? AND cc.status='active' AND cc.consent_status='opted_in' AND fc.status='active'
AND EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=s.tenant_id AND m.user_id=s.owner_id AND m.role='owner' AND m.status='active')
AND (SELECT COUNT(*) FROM kiki_reply_send_claims dup WHERE dup.tenant_id=s.tenant_id AND dup.owner_id=s.owner_id AND dup.provider_account_id=s.provider_account_id AND dup.channel='whatsapp' AND dup.provider_message_id=s.provider_message_id AND dup.state='provider_accepted')=1
ON CONFLICT DO NOTHING`;
export function createKikiWhatsappReceiptReceiver({db,loadBinding,loadHmacKey,now=Date.now,privatePilotEnabled=false}={}){
  if(typeof db?.prepare!=='function'||typeof loadBinding!=='function'||typeof loadHmacKey!=='function')throw Error('kiki_receipt_configuration_required');
  return async function receive({rawBytes,signatureHeader}={}){
    if(privatePilotEnabled!==true)return {state:'disabled',recorded:0,sendAuthorized:false};
    // Request host must bound the stream at MAX_BYTES before constructing rawBytes.
    if(!(rawBytes instanceof Uint8Array)||rawBytes.length===0||rawBytes.length>MAX_BYTES)throw Error('kiki_receipt_size_invalid');
    const raw=rawBytes.slice(),sig=signature(signatureHeader),binding=structuredClone(await loadBinding());
    if(!sig||!validBinding(binding))throw Error('kiki_receipt_unverified');
    const key=await loadHmacKey({tenantId:binding.tenantId,ownerId:binding.ownerId,connectionId:binding.connectionId,revision:binding.connectionRevision});
    if(!key||!await crypto.subtle.verify('HMAC',key,sig,raw))throw Error('kiki_receipt_unverified');
    let payload;try{payload=JSON.parse(dec.decode(raw))}catch{throw Error('kiki_receipt_invalid_payload')}
    const at=now();if(!Number.isSafeInteger(at)||payload?.object!=='whatsapp_business_account'||!Array.isArray(payload.entry)||payload.entry.length>MAX_EVENTS)throw Error('kiki_receipt_invalid_payload');
    const events=[];let examined=0;
    // Unrelated inbound message content is never returned, retained or interpreted.
    for(const entry of payload.entry){
      if(entry?.id!==binding.wabaId)continue;
      if(!Array.isArray(entry.changes)||entry.changes.length>MAX_EVENTS)throw Error('kiki_receipt_invalid_payload');
      for(const change of entry.changes){
        if(change?.field!=='messages'||change.value?.messaging_product!=='whatsapp'||change.value?.metadata?.phone_number_id!==binding.providerAccountId)continue;
        if(change.value.statuses===undefined)continue;
        if(!Array.isArray(change.value.statuses))throw Error('kiki_receipt_invalid_payload');
        for(const s of change.value.statuses){
          if(++examined>MAX_EVENTS)throw Error('kiki_receipt_invalid_payload');
          const eventAt=time(s?.timestamp,at);
          if(!message(s?.id)||!phone(s?.recipient_id)||!statuses.has(s?.status)||eventAt===null)continue;
          events.push({messageId:s.id,recipientId:s.recipient_id,status:s.status,eventAt});
        }
      }
    }
    let recorded=0;
    // No write until complete payload validates. Repeat delivery of a status is idempotent.
    for(const e of events){
      const current=await loadBinding();if(!validBinding(current)||bindingKey(current)!==bindingKey(binding))return {state:'binding_changed',recorded,sendAuthorized:false};
      const checked=now();if(!Number.isSafeInteger(checked)||e.eventAt<checked-MAX_AGE||e.eventAt>checked+FUTURE_TOLERANCE)continue;
      const contactHash=await sha([binding.tenantId,'whatsapp','+'+e.recipientId]);
      const eventKey=await sha([binding.tenantId,binding.providerAccountId,e.messageId,e.status,e.eventAt]);
      const r=await db.prepare(INSERT).bind(eventKey,e.status,e.eventAt,checked,binding.tenantId,binding.ownerId,binding.connectionId,binding.providerAccountId,binding.connectionRevision,e.messageId,e.eventAt,checked,contactHash).run();
      recorded+=Number(r?.meta?.changes??0);
    }
    return {state:'processed',recorded,sendAuthorized:false};
  };
}
// Owner-facing bounded projection on a previously authenticated exact claim.
// Accepted is not delivered; read is not evidence that PDF contents were opened.
export function projectKikiWhatsappDelivery(claim,receipts){
  if(claim?.state!=='provider_accepted')return {state:claim?.state==='unknown'?'unknown':'not_confirmed',deliveryConfirmed:false,readConfirmed:false,autoRetry:false};
  if(claim.channel!=='whatsapp'||!Number.isSafeInteger(claim.dispatch_started_at)||!Array.isArray(receipts)||receipts.length>128)return {state:'verification_unavailable',deliveryConfirmed:false,readConfirmed:false,autoRetry:false};
  if(receipts.some(r=>r.tenant_id!==claim.tenant_id||r.owner_id!==claim.owner_id||r.claim_id!==claim.id||r.provider_account_id!==claim.provider_account_id||r.provider_message_id!==claim.provider_message_id||!statuses.has(r.status)||!Number.isSafeInteger(r.event_at)||r.event_at+1000<claim.dispatch_started_at))
    return {state:'verification_unavailable',deliveryConfirmed:false,readConfirmed:false,autoRetry:false};
  const set=new Set(receipts.map(r=>r.status)),delivered=set.has('delivered')||set.has('read'),read=set.has('read'),failed=set.has('failed');
  if(failed&&delivered)return {state:'conflicting_receipts_review',deliveryConfirmed:false,readConfirmed:false,autoRetry:false};
  if(failed)return {state:'provider_reported_failed',deliveryConfirmed:false,readConfirmed:false,autoRetry:false};
  return {state:read?'read':delivered?'delivered':set.has('sent')?'sent':'provider_accepted',deliveryConfirmed:delivered,readConfirmed:read,autoRetry:false};
}
