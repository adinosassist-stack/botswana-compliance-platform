import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {recordVendorEvent,readVendorDay} from '../server/vendor-retail-store.mjs';
function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON; CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT); CREATE TABLE operating_locations(tenant_id TEXT,id TEXT,active INTEGER,name TEXT); INSERT INTO memberships VALUES (\'t\',\'u\',\'owner\',\'active\'),(\'other\',\'v\',\'owner\',\'active\'); INSERT INTO operating_locations VALUES (\'t\',\'market\',1,\'Market\'),(\'other\',\'market\',1,\'Other\');');
 sql.exec("CREATE TABLE finance_customers(tenant_id TEXT,id TEXT,status TEXT); CREATE TABLE finance_invoices(tenant_id TEXT,id TEXT,customer_id TEXT,total_minor INTEGER,currency TEXT,status TEXT); INSERT INTO finance_customers VALUES ('t','debtor','active'),('other','debtor','active'); INSERT INTO finance_invoices VALUES ('t','invoice-1','debtor',1000,'BWP','issued'),('other','invoice-2','debtor',1000,'BWP','issued');");
 sql.exec("CREATE TABLE subscriptions(tenant_id TEXT PRIMARY KEY,plan TEXT,status TEXT,trial_ends_at TEXT,current_period_ends_at TEXT); INSERT INTO subscriptions VALUES ('t','protect','trialing',datetime('now','+14 days'),NULL),('other','protect','active',NULL,datetime('now','+30 days'));");
 sql.exec(readFileSync(new URL('../db/drafts/vendor-retail-phase0.sql',import.meta.url),'utf8'));
 let beforeBatch=null;
 const db={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args),all:async()=>({results:sql.prepare(query).all(...args)}),run:()=>sql.prepare(query).run(...args)}}}},async batch(stmts){if(beforeBatch){const f=beforeBatch;beforeBatch=null;await f();}sql.exec('BEGIN');try{const results=stmts.map(s=>{s.run();return {success:true}});sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 const scope={tenantId:'t',locationId:'market',actorId:'u',role:'owner'};
 const now=new Date('2026-12-27T08:00:00Z');let count=0;
 const event=(request,sc=scope)=>recordVendorEvent({db,scope:sc,now,request,newId:()=>String(++count)});
 const p=(sku='tomato',key='create-product-00001')=>event({kind:'product',requestKey:key,sku,name:sku,unit:'each',unitPriceMinor:200});
 const receive=(sku='tomato',key='receive-stock-00001')=>event({kind:'receive',requestKey:key,sku,quantityMilli:100000,costMinor:15000,method:'cash'});
 const sale=(key='sell-tomatoes-00001',quantityMilli=5000,method='cash')=>event({kind:'sale',requestKey:key,lines:[{sku:'tomato',quantityMilli}],tenders:[{method,amountMinor:quantityMilli/1000*200}]});
 const day=()=>readVendorDay({db,scope,now});
 return {sql,db,scope,event,p,receive,sale,day,before:f=>{beforeBatch=f}};
}
test('product, purchase, cash checkout, expense, spoilage and financial summary survive reload',async()=>{
 const f=fixture();await f.p();await f.receive();const s=await f.sale();assert.equal(s.recorded,true);assert.equal(s.snapshot.invoiceIssued,false);
 await f.event({kind:'expense',requestKey:'expense-market-00001',amountMinor:100,method:'cash',reason:'Market fee'});
 await f.event({kind:'spoilage',requestKey:'spoilage-stock-00001',sku:'tomato',quantityMilli:1000,reason:'Damaged'});
 const d=await f.day();assert.equal(d.products[0].availableMilli,94000);assert.equal(d.products[0].carryingCostMinor,14100);
 assert.deepEqual(d.totals,{salesMinor:1000,costOfGoodsMinor:750,grossProfitMinor:250,purchaseMinor:15000,expenseMinor:100,spoilageMinor:150,cashInMinor:1000,cashOutMinor:15100,creditSalesMinor:0,externalPendingInMinor:0,externalPendingOutMinor:0,netCashMovementMinor:-14100,estimatedOperatingProfitMinor:0});assert.equal(d.financeReconciled,false);
});
test('lost response retry exactly once; changed body rejected',async()=>{const f=fixture();await f.p();await f.receive();const a=await f.sale();const b=await f.sale();assert.equal(a.eventId,b.eventId);assert.equal(b.replayed,true);await assert.rejects(f.sale('sell-tomatoes-00001',6000),/vendor_request_conflict/);assert.equal((await f.day()).products[0].availableMilli,95000)});
test('stock race aborts whole multi-line sale; no partial first line',async()=>{
 const f=fixture();await f.p();await f.receive();await f.p('onion','create-product-00002');await f.receive('onion','receive-stock-00002');
 f.before(()=>f.event({kind:'sale',requestKey:'sell-onions-race-001',lines:[{sku:'onion',quantityMilli:100000}],tenders:[{method:'cash',amountMinor:20000}]}));
 await assert.rejects(f.event({kind:'sale',requestKey:'sell-mixed-race-0001',lines:[{sku:'tomato',quantityMilli:5000},{sku:'onion',quantityMilli:5000}],tenders:[{method:'cash',amountMinor:2000}]}),/vendor_conflict_refresh/);
 const d=await f.day();assert.equal(d.products.find(p=>p.sku==='tomato').availableMilli,100000);assert.equal(d.products.find(p=>p.sku==='onion').availableMilli,0);assert.equal(d.totals.salesMinor,20000);
});
test('replay race produces one posting; revoked membership denies mutation including race',async()=>{
 const f=fixture();await f.p();await f.receive();f.before(()=>f.sale());const r=await f.sale();assert.equal(r.replayed,true);assert.equal((await f.day()).products[0].availableMilli,95000);
 f.before(()=>f.sql.exec("UPDATE memberships SET status='revoked' WHERE tenant_id='t'"));
 await assert.rejects(f.sale('sell-tomatoes-00002'));assert.equal(f.sql.prepare("SELECT available_milli FROM vendor_retail_products WHERE tenant_id='t'").get().available_milli,95000);await assert.rejects(f.day(),/vendor_forbidden/);
});
test('tenant/branch isolation and owner-only access; no fake credit invoice',async()=>{
 const f=fixture();await f.p();await f.receive();
 await assert.rejects(f.event({kind:'expense',requestKey:'expense-forged-00001',method:'cash',amountMinor:100,reason:'x'},{...f.scope,tenantId:'other'}),/vendor_forbidden/);
 await assert.rejects(f.event({kind:'expense',requestKey:'expense-forged-00001',method:'cash',amountMinor:100,reason:'x'},{...f.scope,locationId:'foreign'}),/vendor_forbidden/);
 await assert.rejects(f.event({kind:'expense',requestKey:'expense-forged-00001',method:'cash',amountMinor:100,reason:'x'},{...f.scope,role:'manager'}),/vendor_forbidden/);
 await assert.rejects(f.sale('sell-credit-test-0001',5000,'credit'),/canonical_credit_invoice_required|credit_requires_customer/);
 assert.equal((await f.day()).products[0].availableMilli,100000);
});
test('mobile-money sale is pending; date uses Gaborone and no claimed settlement',async()=>{
 const f=fixture();await f.p();await f.receive();const s=await f.sale('sell-mobile-money-01',5000,'mobile_money');assert.equal(s.snapshot.tenders[0].state,'pending_verification');
 const d=await f.day();assert.equal(d.totals.cashInMinor,0);assert.equal(d.totals.externalPendingInMinor,1000);
 const next=await readVendorDay({db:f.db,scope:f.scope,now:new Date('2026-12-27T22:30:00Z')});assert.equal(next.businessDate,'2026-12-28');assert.equal(next.totals.salesMinor,0);assert.equal(next.products[0].availableMilli,95000);
});

test('HTTP adapter default off, unauthorized, rejects missing CSRF, posts and reads actual scoped rows',async()=>{
 const {handleVendorRetailRequest}=await import('../cloudflare/src/vendor-retail-http.js');
 const f=fixture(),auth={tenant_id:'t',user_id:'u',role:'owner'},enabled={DB:f.db,THEBE_VENDOR_MODE_ENABLED:'true'};
 const call=(path,{method='GET',body,env=enabled,who=auth,allow=true}={})=>handleVendorRetailRequest({request:new Request('https://example.test'+path,{method,headers:{'x-vendor-tenant':'t','x-vendor-actor':'u'},...(body?{body:JSON.stringify(body)}:{})}),env,auth:who,readJson:req=>req.json(),mutationAllowed:()=>allow});
 assert.equal((await call('/api/vendor/locations',{env:{DB:f.db}})).status,404);
 assert.equal((await call('/api/vendor/locations',{who:null})).status,401);
 assert.equal((await call('/api/vendor/locations',{who:{...auth,role:'manager'}})).status,403);
 assert.deepEqual((await (await call('/api/vendor/locations')).json()).items,[{id:'market',name:'Market'}]);
 const path='/api/vendor/locations/market/events',body={kind:'product',requestKey:'product-http-test-001',sku:'x',name:'X',unit:'each',unitPriceMinor:100};
 assert.equal((await call(path,{method:'POST',body,allow:false})).status,403);
 assert.equal((await call(path,{method:'POST',body})).status,201);
 assert.equal((await call(path,{method:'POST',body})).status,200);
 assert.equal((await call('/api/vendor/locations/foreign/day')).status,403);
 assert.equal((await (await call('/api/vendor/locations/market/day')).json()).products.length,1);
});

test('credit uses exactly one canonical issued invoice and never creates a competing debtor record',async()=>{
 const f=fixture();await f.p();await f.receive();
 const req={kind:'sale',requestKey:'sale-credit-linked-01',lines:[{sku:'tomato',quantityMilli:5000}],tenders:[{method:'credit',amountMinor:1000}],customerId:'debtor',invoiceId:'invoice-1'};
 await assert.rejects(f.event({...req,invoiceId:'invoice-2'}),/canonical_credit_invoice_required/);
 const r=await f.event(req);assert.equal(r.snapshot.linkedInvoiceId,'invoice-1');assert.equal(r.snapshot.invoiceIssued,false);
 await assert.rejects(f.event({...req,requestKey:'sale-credit-linked-02'}),/vendor_conflict_refresh/);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM finance_invoices').get().n,2);
 assert.equal((await f.day()).products[0].availableMilli,95000);assert.equal((await f.day()).totals.creditSalesMinor,1000);
});
test('invoice void between preparation and commit rolls back stock and sale',async()=>{
 const f=fixture();await f.p();await f.receive();
 f.before(()=>f.sql.exec("UPDATE finance_invoices SET status='void' WHERE tenant_id='t' AND id='invoice-1'"));
 await assert.rejects(f.event({kind:'sale',requestKey:'sale-credit-void-001',lines:[{sku:'tomato',quantityMilli:5000}],tenders:[{method:'credit',amountMinor:1000}],customerId:'debtor',invoiceId:'invoice-1'}),/vendor_conflict_refresh/);
 assert.equal((await f.day()).products[0].availableMilli,100000);assert.equal((await f.day()).totals.salesMinor,0);
});

test('cash-only sale reversal restores historical cost, is single-use and records refund',async()=>{
 const f=fixture();await f.p();await f.receive();const sale=await f.sale();
 const req={kind:'return',requestKey:'return-sale-00000001',originalEventId:sale.eventId,reason:'Returned in saleable condition'};
 await f.event(req);assert.equal((await f.event(req)).replayed,true);
 await assert.rejects(f.event({...req,requestKey:'return-sale-00000002'}),/vendor_conflict_refresh|already_returned/);
 const d=await f.day();assert.equal(d.products[0].availableMilli,100000);assert.equal(d.products[0].carryingCostMinor,15000);assert.equal(d.totals.salesMinor,0);assert.equal(d.totals.costOfGoodsMinor,0);assert.equal(d.totals.cashOutMinor,16000);
 const external=await f.sale('sale-external-000001',5000,'mobile_money');
 await assert.rejects(f.event({...req,requestKey:'return-external-0001',originalEventId:external.eventId}),/cash_return_only/);
});
test('price and low stock threshold update is revision guarded; historic sale remains original price',async()=>{
 const f=fixture();await f.p();await f.receive();await f.sale();
 const change={kind:'price',requestKey:'price-edit-000000001',sku:'tomato',unitPriceMinor:250,reorderMilli:96000,reason:'New price'};
 await f.event(change);const day=await f.day();assert.equal(day.products[0].unitPriceMinor,250);assert.equal(day.products[0].lowStock,true);assert.equal(day.totals.salesMinor,1000);
 f.before(()=>f.event({...change,requestKey:'price-edit-race-0001',unitPriceMinor:300}));
 await assert.rejects(f.event({...change,requestKey:'price-edit-race-0002',unitPriceMinor:400}),/vendor_conflict_refresh/);
 assert.equal((await f.day()).products[0].unitPriceMinor,300);
});
test('cash closing uses explicit opening and counted amounts and detects stale close',async()=>{
 const f=fixture();await f.p();await f.receive();await f.sale();
 const request={kind:'cash_close',requestKey:'cash-close-000000001',openingMinor:20000,countedMinor:5900,reason:'Cash counted'};
 const res=await f.event(request);assert.equal(res.snapshot.expectedMinor,6000);assert.equal(res.snapshot.varianceMinor,-100);
 assert.equal((await f.day()).cashClose.stale,false);
 await f.sale('sale-after-close-001');assert.equal((await f.day()).cashClose.stale,true);
 f.before(()=>f.sale('sale-close-race-0001'));
 await assert.rejects(f.event({...request,requestKey:'cash-close-race-0001'}),/vendor_conflict_refresh/);
});
test('found stock adjustment has no fabricated purchase or cash movement; unknown cost propagates',async()=>{
 const f=fixture();await f.p();
 await f.event({kind:'adjustment',requestKey:'stock-adjust-0000001',sku:'tomato',quantityMilli:1000,costMinor:null,reason:'Found stock'});
 const d=await f.day();assert.equal(d.products[0].availableMilli,1000);assert.equal(d.products[0].carryingCostMinor,null);assert.equal(d.totals.purchaseMinor,0);assert.equal(d.totals.cashOutMinor,0);
});
test('concurrent duplicate return is atomic and reverse credit is prohibited',async()=>{
 const f=fixture();await f.p();await f.receive();const sale=await f.sale();
 const req={kind:'return',requestKey:'return-race-00000001',originalEventId:sale.eventId,reason:'Received and refunded'};
 f.before(()=>f.event({...req,requestKey:'return-race-00000002'}));
 await assert.rejects(f.event(req),/vendor_conflict_refresh/);assert.equal((await f.day()).products[0].availableMilli,100000);
});

test('offline cash sale preserves advisory capture time but posts on server business date',async()=>{
 const f=fixture();await f.p();await f.receive();
 const req={kind:'sale',requestKey:'offline-capture-0001',lines:[{sku:'tomato',quantityMilli:1000}],tenders:[{method:'cash',amountMinor:200}],offlineCapturedAt:'2026-12-26T08:00:00.000Z'};
 const r=await f.event(req);assert.equal(r.businessDate,'2026-12-27');assert.equal(r.snapshot.offlineCapturedAt,req.offlineCapturedAt);assert.equal(r.snapshot.offlineCaptureIsAdvisory,true);
 assert.equal((await f.event(req)).replayed,true);
 await assert.rejects(f.event({...req,requestKey:'offline-capture-0002',offlineCapturedAt:'yesterday'}),/invalid_offline_capture/);
 await assert.rejects(f.event({...req,requestKey:'offline-capture-0003',tenders:[{method:'mobile_money',amountMinor:200}]}),/offline_cash_sale_only/);
});

test('voice cash preview reads exact scoped catalogue, does not post, and confirms through normal event path',async()=>{
 const {previewVendorVoiceCashSale}=await import('../server/vendor-retail-store.mjs');
 const f=fixture();await f.p();await f.receive();
 const args={db:f.db,auth:{tenant_id:'t',user_id:'u',role:'owner'},entry:{kind:'vendor_cash_sale',description:'Tomato cash sale',amountMinor:1000,location:'Market',product:'tomato',quantityMilli:5000},requestKey:'voice-cash-sale-0001'};
 const preview=await previewVendorVoiceCashSale(args);
 assert.equal(preview.locationId,'market');assert.equal(preview.productName,'tomato');assert.equal(preview.amountMinor,1000);assert.equal((await f.day()).totals.salesMinor,0);
 const r=await f.event(preview.request);assert.equal(r.recorded,true);assert.equal((await f.event(preview.request)).eventId,r.eventId);assert.equal((await f.day()).totals.salesMinor,1000);
});
test('voice preview rejects wrong owner, wrong location/name, price, insufficient stock, unsupported fields and ambiguous product',async()=>{
 const {previewVendorVoiceCashSale}=await import('../server/vendor-retail-store.mjs');
 const f=fixture();await f.p();await f.receive();
 const args={db:f.db,auth:{tenant_id:'t',user_id:'u',role:'owner'},entry:{kind:'vendor_cash_sale',description:'Tomatoes',amountMinor:1000,location:'Market',product:'tomato',quantityMilli:5000},requestKey:'voice-cash-sale-0002'};
 for(const entry of [{location:'Other'},{product:'onion'},{amountMinor:999},{quantityMilli:105000},{quantityMilli:1500},{approved:true},{customer:'someone'}])await assert.rejects(previewVendorVoiceCashSale({...args,entry:{...args.entry,...entry}}));
 await assert.rejects(previewVendorVoiceCashSale({...args,auth:{...args.auth,role:'manager'}}));
 await f.event({kind:'product',requestKey:'second-product-00001',sku:'tomato-2',name:'tomato',unit:'each',unitPriceMinor:200});
 await assert.rejects(previewVendorVoiceCashSale(args),/voice_vendor_product_ambiguous/);
 assert.equal((await f.day()).totals.salesMinor,0);
});
test('voice preview cannot commit at changed price or after membership revocation',async()=>{
 const {previewVendorVoiceCashSale}=await import('../server/vendor-retail-store.mjs');
 const f=fixture();await f.p();await f.receive();
 const args={db:f.db,auth:{tenant_id:'t',user_id:'u',role:'owner'},entry:{kind:'vendor_cash_sale',description:'Tomatoes',amountMinor:1000,location:'Market',product:'tomato',quantityMilli:5000},requestKey:'voice-cash-sale-0003'};
 const preview=await previewVendorVoiceCashSale(args);
 await f.event({kind:'price',requestKey:'voice-price-change-001',sku:'tomato',unitPriceMinor:300,reorderMilli:0,reason:'change'});
 await assert.rejects(f.event(preview.request),/tender_total_mismatch/);
 f.sql.exec("UPDATE memberships SET status='revoked' WHERE tenant_id='t'");
 await assert.rejects(previewVendorVoiceCashSale(args),/vendor_forbidden/);
 await assert.rejects(f.event(preview.request),/vendor_forbidden/);
});
test('governed live voice route authenticates, checks CSRF/session/kill switch and returns unsaved cash preview',async()=>{
 const {handleAgenticLiveVoiceRequest}=await import('../cloudflare/src/agentic-live-voice.js');
 const f=fixture();await f.p();await f.receive();
 const secret='synthetic-session-secret',token='local-test-token',encoder=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const hash=Buffer.from(await crypto.subtle.sign('HMAC',key,encoder.encode(token))).toString('hex');
 f.sql.exec("CREATE TABLE users(id TEXT,session_generation INTEGER,email TEXT); CREATE TABLE sessions(user_id TEXT,tenant_id TEXT,csrf_token TEXT,token_hash TEXT,session_generation INTEGER,expires_at TEXT); CREATE TABLE audit_events(tenant_id TEXT,actor_user_id TEXT,event_type TEXT,entity_type TEXT,entity_id TEXT,event_data TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP); INSERT INTO users VALUES('u',1,'example@test.invalid');");
 f.sql.prepare("INSERT INTO sessions VALUES('u','t','csrf-local',?,1,datetime('now','+1 hour'))").run(hash);
 f.sql.exec("INSERT INTO audit_events(tenant_id,actor_user_id,event_type,entity_type,entity_id,event_data) VALUES('t','u','THEBE_LIVE_SESSION_STARTED','thebe_live_session','voice-1','{}')");
 const env={DB:f.db,SESSION_SECRET:secret,THEBE_LIVE_VOICE_ENABLED:'true',THEBE_VENDOR_MODE_ENABLED:'true',OPENAI_API_KEY:'not-a-real-key-for-local-tests',PUBLIC_ORIGIN:'https://test.invalid'};
 const body={delegationId:'call-1',sessionId:'voice-1',taskText:'Record 5 tomatoes cash P10 at Market',intent:'preview_business_entry',businessEntry:{kind:'vendor_cash_sale',description:'Tomato cash sale',amountMinor:1000,location:'Market',product:'tomato',quantityMilli:5000}};
 const call=(opts={})=>handleAgenticLiveVoiceRequest({request:new Request('https://test.invalid/api/agentic/live/delegation',{method:'POST',headers:{cookie:'bw_session='+token,origin:'https://test.invalid','x-csrf-token':opts.csrf??'csrf-local'},body:JSON.stringify({...body,...opts.body})}),env:{...env,...opts.env},coreFetch:()=>{throw Error('Unexpected delegated execution')}});
 assert.equal((await call({csrf:'wrong'})).status,403);
 assert.equal((await call({body:{sessionId:'missing'}})).status,403);
 assert.equal((await call({env:{AGENT_RUNTIME_KILL_SWITCH:'true'}})).status,503);
 assert.equal((await (await call({env:{THEBE_VENDOR_MODE_ENABLED:'false'}})).json()).ok,false);
 const a=await (await call()).json(),b=await (await call()).json();
 assert.equal(a.ok,true);assert.equal(a.authority.recordSaved,false);assert.equal(a.authority.executionPerformed,false);assert.equal(a.toolOutput.vendorPreview,undefined);assert.equal(a.vendorPreview.request.requestKey,b.vendorPreview.request.requestKey);
 assert.equal((await f.day()).totals.salesMinor,0);
 await f.event(a.vendorPreview.request);assert.equal((await f.day()).totals.salesMinor,1000);
});


test('Vendor expiry keeps history and exact replay readable but denies every new event until renewal',async()=>{
 const {handleVendorRetailRequest}=await import('../cloudflare/src/vendor-retail-http.js');
 const f=fixture(), auth={tenant_id:'t',user_id:'u',role:'owner'},env={DB:f.db,THEBE_VENDOR_MODE_ENABLED:'true'};
 const call=(path,body)=>handleVendorRetailRequest({request:new Request('https://example.test'+path,{method:body?'POST':'GET',headers:{'x-vendor-tenant':'t','x-vendor-actor':'u'},...(body?{body:JSON.stringify(body)}:{})}),env,auth,readJson:r=>r.json(),mutationAllowed:()=>true});
 const path='/api/vendor/locations/market/events',dayPath='/api/vendor/locations/market/day';
 const product={kind:'product',requestKey:'expiry-product-0001',sku:'existing',name:'Existing stock',unit:'each',unitPriceMinor:200};
 assert.equal((await call(path,product)).status,201);
 await f.event({kind:'receive',requestKey:'expiry-receive-0001',sku:'existing',quantityMilli:10000,costMinor:1000,method:'cash'});
 const count=()=>f.sql.prepare("SELECT count(*) n FROM vendor_retail_events WHERE tenant_id='t'").get().n;
 const sale={kind:'sale',requestKey:'expiry-sale-0000001',lines:[{sku:'existing',quantityMilli:1000}],tenders:[{method:'cash',amountMinor:200}]};
 const initial=count(); const renew=(status,trial,paid)=>f.sql.prepare('INSERT OR REPLACE INTO subscriptions VALUES (?,?,?,?,?)').run('t','protect',status,trial,paid);
 const date=f.sql.prepare("SELECT datetime('now','-1 day') past,datetime('now','+1 day') future,datetime('now') boundary").get();
 for(const [status,trial,paid] of [['trialing',date.past,null],['active',null,date.past],['paused',null,date.future],['cancelled',date.future,date.future],['trialing',date.boundary,null],['trialing','invalid',null],['active',null,null]]){
  renew(status,trial,paid);
  const read=await call(dayPath);assert.equal(read.status,200);const data=await read.json();assert.equal(data.canRecord,false);assert.equal(data.products[0].availableMilli,10000);
  const response=await call(path,sale);assert.equal(response.status,402);assert.equal((await response.json()).error,'vendor_subscription_inactive');assert.equal(count(),initial);
  assert.equal((await call(path,product)).status,200,'exact prior record may be recovered without posting again');
 }
 f.sql.exec("DELETE FROM subscriptions WHERE tenant_id='t'");assert.equal((await call(path,sale)).status,402);assert.equal(count(),initial);
 renew('active',null,date.future);assert.equal((await (await call(dayPath)).json()).canRecord,true);
 assert.equal((await call(path,sale)).status,201);assert.equal(count(),initial+1);assert.equal((await f.day()).products[0].availableMilli,9000);
 assert.equal((await call(path,sale)).status,200);assert.equal(count(),initial+1);
});
test('Vendor subscription pause between preparation and commit rolls back product, sale and expense',async()=>{
 const f=fixture();await f.p();await f.receive();
 const count=()=>f.sql.prepare("SELECT count(*) n FROM vendor_retail_events WHERE tenant_id='t'").get().n;
 const before=count();for(const request of [{kind:'product',requestKey:'race-new-product-01',sku:'new',name:'New',unit:'each',unitPriceMinor:100},{kind:'sale',requestKey:'race-expiry-sale-01',lines:[{sku:'tomato',quantityMilli:5000}],tenders:[{method:'cash',amountMinor:1000}]},{kind:'expense',requestKey:'race-expiry-expense',amountMinor:100,method:'cash',reason:'Fee'}]){
  f.sql.exec("UPDATE subscriptions SET status='trialing',trial_ends_at=datetime('now','+1 day') WHERE tenant_id='t'");
  f.before(()=>f.sql.exec("UPDATE subscriptions SET status='paused' WHERE tenant_id='t'"));
  await assert.rejects(f.event(request),/vendor_subscription_inactive/);assert.equal(count(),before);assert.equal((await f.day()).products.length,1);assert.equal((await f.day()).products[0].availableMilli,100000);
 }
});
