import test from 'node:test';
import assert from 'node:assert/strict';
import {createVendorOfflineQueue} from '../public/js/vendor-offline-queue.mjs';
function memory(){const map=new Map();return {map,read:async k=>structuredClone(map.get(k)||null),compareAndSwap:async(k,rev,next)=>{if((map.get(k)?.revision??0)!==rev)return false;map.set(k,structuredClone(next));return true}}}
const scope={tenantId:'tenant-a',actorId:'owner-a'};
const secret='correct horse battery vendor';
const request={kind:'sale',lines:[{sku:'tomato',quantityMilli:1000}],tenders:[{method:'cash',amountMinor:200}]};
const key='offline-sale-00000001',now=()=>new Date('2026-12-27T08:00:00Z');
test('encrypted drafts survive recreation, wrong passphrase and other tenant cannot read',async()=>{
 const store=memory(),q=await createVendorOfflineQueue({store,scope,now});
 await q.enqueue({passphrase:secret,locationId:'market',request:{...request,requestKey:key}});
 const raw=[...store.map.values()][0];assert.equal(raw.revision,1);assert.ok(raw.ciphertext instanceof Uint8Array);
 assert.equal(JSON.stringify(raw).includes('tomato'),false);assert.equal(JSON.stringify(raw).includes(secret),false);
 const reopened=await createVendorOfflineQueue({store,scope,now});
 const drafts=await reopened.list(secret);assert.equal(drafts[0].request.requestKey,key);assert.equal(drafts[0].request.offlineCapturedAt,'2026-12-27T08:00:00.000Z');
 await assert.rejects(reopened.list('wrong password 1234'),/offline_unlock_failed/);
 const other=await createVendorOfflineQueue({store,scope:{...scope,tenantId:'other'},now});assert.deepEqual(await other.list(secret),[]);
});
test('ambiguous response retains exact draft, confirmed sync removes only acknowledged record',async()=>{
 const store=memory(),q=await createVendorOfflineQueue({store,scope,now});
 await q.enqueue({passphrase:secret,locationId:'market',request:{...request,requestKey:key}});
 await q.enqueue({passphrase:secret,locationId:'market',request:{...request,requestKey:'offline-sale-00000002'}});
 await assert.rejects(q.syncOne({passphrase:secret,requestKey:key,post:async()=>{throw Error('network')}}),/network/);
 assert.equal((await q.list(secret)).length,2);
 await assert.rejects(q.syncOne({passphrase:secret,requestKey:key,post:async()=>({recorded:false})}),/offline_unconfirmed/);
 await q.syncOne({passphrase:secret,requestKey:key,post:async(d)=>{assert.equal(d.locationId,'market');assert.equal(d.request.requestKey,key);return {recorded:true,eventId:'server-event'}}});
 assert.deepEqual((await q.list(secret)).map(d=>d.request.requestKey),['offline-sale-00000002']);
});
test('only anonymous cash sales, no malformed amounts, passphrase required and no duplicate request',async()=>{
 const q=await createVendorOfflineQueue({store:memory(),scope,now});
 const enqueue=(r,passphrase=secret)=>q.enqueue({passphrase,locationId:'market',request:{...r,requestKey:key}});
 await assert.rejects(enqueue({...request,customerId:'a'}),/offline_cash_sale_only/);
 await assert.rejects(enqueue({...request,tenders:[{method:'credit',amountMinor:200}]}),/offline_cash_sale_only/);
 await assert.rejects(enqueue({...request,lines:[{sku:'x',quantityMilli:-1}]}),/offline_cash_sale_only/);
 await assert.rejects(enqueue(request,'1234'),/offline_passphrase_required/);
 await enqueue(request);await assert.rejects(enqueue(request),/offline_duplicate_request/);
});
test('two concurrent enqueues preserve both entries; tamper fails closed',async()=>{
 const store=memory(),a=await createVendorOfflineQueue({store,scope,now}),b=await createVendorOfflineQueue({store,scope,now});
 await Promise.all([a.enqueue({passphrase:secret,locationId:'market',request:{...request,requestKey:key}}),b.enqueue({passphrase:secret,locationId:'market',request:{...request,requestKey:'offline-sale-00000002'}})]);
 assert.equal((await a.list(secret)).length,2);const row=[...store.map.values()][0];row.ciphertext[0]^=1;await assert.rejects(a.list(secret),/offline_unlock_failed/);
});
