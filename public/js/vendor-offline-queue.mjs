// Opt-in, encrypted, owner-scoped cash-sale drafts. No payment/stock confirmation
// until the canonical server accepts the same idempotency key. Never persist a
// passphrase, cleartext catalogue/customer data, or session/CSRF credentials.
const encoder=new TextEncoder(),decoder=new TextDecoder();
const ITERATIONS=600000,MAX_DRAFTS=20,MAX_BYTES=24000;
const fail=code=>{throw Error(code)};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const id=v=>typeof v==='string'&&v.length>0&&v.length<=120&&v.trim()===v&&!/[\u0000-\u001f\u007f]/u.test(v);
const keyOk=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,80}$/.test(v);
const integer=(v,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const password=p=>{if(typeof p!=='string'||p.length<12||p.length>200)fail('offline_passphrase_required');return p};
function validateRequest(r){
 if(!exact(r,['kind','requestKey','lines','tenders'])||r.kind!=='sale'||!keyOk(r.requestKey)||!Array.isArray(r.lines)||r.lines.length<1||r.lines.length>100||!Array.isArray(r.tenders)||r.tenders.length!==1)fail('offline_cash_sale_only');
 const seen=new Set();for(const line of r.lines){if(!exact(line,['sku','quantityMilli'])||!id(line.sku)||!integer(line.quantityMilli,1,1000000000)||seen.has(line.sku))fail('offline_cash_sale_only');seen.add(line.sku)}
 const t=r.tenders[0];if(!exact(t,['method','amountMinor'])||t.method!=='cash'||!integer(t.amountMinor,1))fail('offline_cash_sale_only');
 if(encoder.encode(JSON.stringify(r)).length>MAX_BYTES)fail('offline_cash_sale_only');
}
function hex(b){return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('')}
async function keyFor(crypto,passphrase,salt){
 const material=await crypto.subtle.importKey('raw',encoder.encode(password(passphrase)),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function createVendorOfflineQueue({store,scope,crypto=globalThis.crypto,now=()=>new Date()}={}){
 if(!store?.read||!store?.compareAndSwap||!crypto?.subtle||!id(scope?.tenantId)||!id(scope?.actorId))fail('offline_unavailable');
 const scopeKey=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify([scope.tenantId,scope.actorId])))));
 const aad=revision=>encoder.encode(JSON.stringify(['thebe-vendor-offline-v1',scopeKey,revision]));
 async function decode(passphrase,row){
  password(passphrase);if(!row)return [];
  try{
   if(!integer(row.revision,1)||!(row.salt instanceof Uint8Array)||row.salt.length!==16||!(row.iv instanceof Uint8Array)||row.iv.length!==12||!(row.ciphertext instanceof Uint8Array)||row.ciphertext.length>MAX_DRAFTS*MAX_BYTES+4096)fail('invalid_vault');
   const k=await keyFor(crypto,passphrase,row.salt);
   const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv,additionalData:aad(row.revision)},k,row.ciphertext);
   const drafts=JSON.parse(decoder.decode(plain));if(!Array.isArray(drafts)||drafts.length>MAX_DRAFTS)fail('invalid_vault');
   for(const d of drafts){if(!id(d.locationId)||!exact(d.request,['kind','requestKey','lines','tenders','offlineCapturedAt']))fail('invalid_vault');const {offlineCapturedAt,...r}=d.request;validateRequest(r);if(typeof offlineCapturedAt!=='string'||new Date(offlineCapturedAt).toISOString()!==offlineCapturedAt)fail('invalid_vault')}
   return drafts;
  }catch{fail('offline_unlock_failed')}
 }
 async function encode(passphrase,drafts,revision){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),k=await keyFor(crypto,passphrase,salt);
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(revision)},k,encoder.encode(JSON.stringify(drafts))));
  return {revision,salt,iv,ciphertext};
 }
 async function modify(passphrase,change){
  for(let n=0;n<8;n++){const row=await store.read(scopeKey),revision=row?.revision??0,drafts=await decode(passphrase,row);const next=change(drafts);const encrypted=await encode(passphrase,next,revision+1);if(await store.compareAndSwap(scopeKey,revision,encrypted))return}
  fail('offline_queue_busy');
 }
 return Object.freeze({
  async list(passphrase){return decode(passphrase,await store.read(scopeKey))},
  async enqueue({passphrase,locationId,request}){
   validateRequest(request);password(passphrase);if(!id(locationId)||!/^[A-Za-z0-9_-]{1,120}$/.test(locationId))fail('offline_cash_sale_only');
   const draft={locationId,request:{...structuredClone(request),offlineCapturedAt:now().toISOString()}};
   await modify(passphrase,drafts=>{if(drafts.length>=MAX_DRAFTS)fail('offline_queue_full');if(drafts.some(d=>d.request.requestKey===draft.request.requestKey))fail('offline_duplicate_request');return [...drafts,draft]});return {queued:true,requestKey:request.requestKey};
  },
  async syncOne({passphrase,requestKey,post}){
   if(!keyOk(requestKey)||typeof post!=='function')fail('offline_unavailable');
   const draft=(await decode(passphrase,await store.read(scopeKey))).find(d=>d.request.requestKey===requestKey);if(!draft)fail('offline_draft_missing');
   const result=await post(structuredClone(draft));
   if(result?.recorded!==true||!id(result.eventId))fail('offline_unconfirmed');
   await modify(passphrase,drafts=>drafts.filter(d=>d.request.requestKey!==requestKey));return result;
  }
 });
}
/** Atomic IndexedDB CAS makes competing tabs unable to overwrite other drafts.
 * Only encrypted bytes and opaque scope hashes are stored; browser support and
 * private-mode persistence must still be qualified on physical devices. */
export async function openVendorOfflineStore(indexedDB=globalThis.indexedDB){
 if(!indexedDB)fail('offline_unavailable');
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('thebe-vendor-offline-v1',1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('vaults'))r.result.createObjectStore('vaults')};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(Error('offline_unavailable'));r.onblocked=()=>reject(Error('offline_unavailable'))});
 return {
  read:key=>new Promise((resolve,reject)=>{const tx=db.transaction('vaults','readonly'),r=tx.objectStore('vaults').get(key);tx.oncomplete=()=>resolve(r.result??null);tx.onerror=tx.onabort=()=>reject(Error('offline_storage_failed'))}),
  compareAndSwap:(key,expected,next)=>new Promise((resolve,reject)=>{const tx=db.transaction('vaults','readwrite'),store=tx.objectStore('vaults'),r=store.get(key);let matched=false;r.onsuccess=()=>{if((r.result?.revision??0)===expected){matched=true;store.put(next,key)}};tx.oncomplete=()=>resolve(matched);tx.onerror=tx.onabort=()=>reject(Error('offline_storage_failed'))}),
  close:()=>db.close()
 };
}
