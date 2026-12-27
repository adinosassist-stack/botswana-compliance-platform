// Unmounted private-pilot webhook candidate. Source metadata only; no message body,
// media download, model call, external send or inferred customer from address alone.
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x), account=x=>typeof x==='string'&&/^[0-9]{5,32}$/.test(x);
const phone=x=>typeof x==='string'&&/^[1-9][0-9]{7,14}$/.test(x), mid=x=>typeof x==='string'&&/^wamid\.[A-Za-z0-9_.:=+/-]{1,250}$/.test(x);
const types=new Set(['text','image','document','audio','video','interactive','button']);
const hex=a=>Array.from(new Uint8Array(a),x=>x.toString(16).padStart(2,'0')).join('');
const hash=async v=>hex(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(v))));
const sig=x=>typeof x==='string'&&/^sha256=[a-f0-9]{64}$/.test(x)?new Uint8Array(x.slice(7).match(/../g).map(v=>parseInt(v,16))):null;
const valid=(b,t)=>b?.enabled===true&&b.isolatedTestAccount===true&&b.pilot==='lovely-tombstones'&&b.channel==='whatsapp'&&id(b.tenantId)&&id(b.ownerId)&&id(b.connectionId)&&account(b.providerAccountId)&&account(b.wabaId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>0&&Number.isSafeInteger(b.pilotStartedAt)&&b.pilotStartedAt<=t;
const fp=b=>JSON.stringify([b.tenantId,b.ownerId,b.connectionId,b.connectionRevision,b.providerAccountId,b.wabaId,b.pilotStartedAt]);
const freshness=24*60*60*1000;
const INSERT=`INSERT INTO kiki_whatsapp_inbound(tenant_id,owner_id,connection_id,connection_revision,provider_account_id,provider_message_id,contact_id,customer_id,received_at,recorded_at,media_kind)
SELECT c.tenant_id,c.owner_id,c.id,c.revision,c.provider_account_id,?,cc.id,cc.customer_id,?,?,?
FROM kiki_pilot_connection_state c JOIN customer_contacts cc ON cc.tenant_id=c.tenant_id AND cc.channel='whatsapp' AND cc.contact_hash=?
JOIN finance_customers fc ON fc.tenant_id=cc.tenant_id AND fc.id=cc.customer_id
WHERE c.tenant_id=? AND c.owner_id=? AND c.id=? AND c.revision=? AND c.provider_account_id=? AND c.channel='whatsapp' AND c.isolated_test_account=1 AND c.enabled=1 AND c.expires_at>?
AND cc.status='active' AND cc.consent_status='opted_in' AND fc.status='active'
AND (SELECT COUNT(*) FROM customer_contacts x JOIN finance_customers y ON y.tenant_id=x.tenant_id AND y.id=x.customer_id WHERE x.tenant_id=c.tenant_id AND x.contact_hash=cc.contact_hash AND x.channel='whatsapp' AND x.status='active' AND y.status='active')=1
AND EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=c.tenant_id AND m.user_id=c.owner_id AND m.role='owner' AND m.status='active') ON CONFLICT DO NOTHING`;
export function createKikiWhatsappInbound({db,loadBinding,loadHmacKey,now=Date.now,privatePilotEnabled=false}={}){
 if(typeof db?.prepare!=='function'||typeof loadBinding!=='function'||typeof loadHmacKey!=='function')throw Error('kiki_inbound_configuration_required');
 return async function receive({rawBytes,signatureHeader}={}){
  if(privatePilotEnabled!==true)return {state:'disabled',recorded:0,sendAuthorized:false};
  if(!(rawBytes instanceof Uint8Array)||rawBytes.length===0||rawBytes.length>65536)throw Error('kiki_inbound_size_invalid');
  const raw=rawBytes.slice(),signature=sig(signatureHeader),binding=structuredClone(await loadBinding()),at=now();
  if(!Number.isSafeInteger(at)||!signature||!valid(binding,at))throw Error('kiki_inbound_unverified');
  const key=await loadHmacKey({tenantId:binding.tenantId,ownerId:binding.ownerId,connectionId:binding.connectionId,revision:binding.connectionRevision});
  if(!key||!await crypto.subtle.verify('HMAC',key,signature,raw))throw Error('kiki_inbound_unverified');
  let p;try{p=JSON.parse(dec.decode(raw))}catch{throw Error('kiki_inbound_invalid_payload')}
  if(p?.object!=='whatsapp_business_account'||!Array.isArray(p.entry)||p.entry.length>32)throw Error('kiki_inbound_invalid_payload');
  const events=[];let examined=0;
  for(const entry of p.entry){
   if(entry?.id!==binding.wabaId)continue;
   if(!Array.isArray(entry.changes)||entry.changes.length>32)throw Error('kiki_inbound_invalid_payload');
   for(const change of entry.changes){
    const v=change?.value;
    if(change?.field!=='messages'||v?.messaging_product!=='whatsapp'||v.metadata?.phone_number_id!==binding.providerAccountId)continue;
    if(v.messages===undefined)continue;
    if(!Array.isArray(v.messages))throw Error('kiki_inbound_invalid_payload');
    for(const m of v.messages){
     if(++examined>32)throw Error('kiki_inbound_invalid_payload');
     if(!mid(m?.id)||!phone(m?.from)||!types.has(m?.type)||typeof m.timestamp!=='string'||!/^\d{10}$/.test(m.timestamp))continue;
     const t=Number(m.timestamp)*1000;
     if(t<binding.pilotStartedAt||t<at-freshness||t>at)continue; // no history or future events
     events.push({messageId:m.id,from:m.from,t,kind:m.type});
    }
   }
  }
  let recorded=0;
  for(const event of events){
   const next=await loadBinding(),checked=now();
   if(!Number.isSafeInteger(checked)||!valid(next,checked)||fp(next)!==fp(binding))return {state:'binding_changed',recorded,sendAuthorized:false};
   if(event.t<checked-freshness||event.t>checked)continue;
   const contactHash=await hash([binding.tenantId,'whatsapp','+'+event.from]);
   const result=await db.prepare(INSERT).bind(event.messageId,event.t,checked,event.kind,contactHash,binding.tenantId,binding.ownerId,binding.connectionId,binding.connectionRevision,binding.providerAccountId,checked).run();
   recorded+=Number(result?.meta?.changes??0);
  }
  // A signed inbound observation is not proof that staff have not already replied.
  return {state:'review_only',recorded,nativeReplyVerified:false,sendAuthorized:false};
 };
}
