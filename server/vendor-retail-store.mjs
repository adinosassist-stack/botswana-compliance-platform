import {prepareVendorSale} from './vendor-sale-preparation.mjs';
const MAX=Number.MAX_SAFE_INTEGER;
const UNITS=new Set(['each','pack','kg','litre','metre']);
const METHODS=new Set(['cash','mobile_money','bank_transfer']);
const keyOk=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,80}$/.test(v);
const str=(v,max=120)=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\u0000-\u001f\u007f]/u.test(v);
const int=(v,lo=0,hi=MAX)=>Number.isSafeInteger(v)&&v>=lo&&v<=hi;
const check=(ok,code)=>{if(!ok)throw Object.assign(new Error(code),{code});};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const sum=(a,b)=>{const n=BigInt(a)+BigInt(b);check(n<=BigInt(MAX)&&n>=-BigInt(MAX),'amount_overflow');return Number(n);};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const first=async(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
// Use the same status and UTC database-time boundary as tenantPlan in worker.js.
const CURRENT_SUBSCRIPTION="EXISTS (SELECT 1 FROM subscriptions WHERE tenant_id=? AND ((status='trialing' AND datetime(trial_ends_at)>datetime('now')) OR (status='active' AND datetime(current_period_ends_at)>datetime('now'))))";
export async function vendorSubscriptionCurrent(db,tenantId){
 const row=await first(db,`SELECT ${CURRENT_SUBSCRIPTION} AS period_current`,tenantId);
 return Number(row?.period_current)===1;
}
const dateNow=(now)=>new Date(now.getTime()+2*3600000).toISOString().slice(0,10);
const projection='tenant_id tenantId,location_id locationId,sku,name,unit,unit_price_minor unitPriceMinor,available_milli availableMilli,carrying_cost_minor carryingCostMinor,reorder_milli reorderMilli,revision';
async function authority(db,s){
 check(s?.role==='owner'&&str(s.tenantId)&&str(s.actorId)&&str(s.locationId),'vendor_forbidden');
 check(await first(db,"SELECT 1 ok FROM memberships m JOIN operating_locations l ON l.tenant_id=m.tenant_id WHERE m.tenant_id=? AND m.user_id=? AND m.role='owner' AND m.status='active' AND l.id=? AND l.active=1",s.tenantId,s.actorId,s.locationId),'vendor_forbidden');
}
const getProducts=(db,s)=>all(db,`SELECT ${projection} FROM vendor_retail_products WHERE tenant_id=? AND location_id=? ORDER BY sku LIMIT 1001`,s.tenantId,s.locationId);
const existing=(db,s,key)=>first(db,'SELECT location_id,actor_id,request_json,snapshot_json,event_id,business_date FROM vendor_retail_events WHERE tenant_id=? AND request_key=?',s.tenantId,key);
function replay(row,s,body){
 check(row.location_id===s.locationId&&row.actor_id===s.actorId&&row.request_json===body,'vendor_request_conflict');
 return {eventId:row.event_id,replayed:true,recorded:true,businessDate:row.business_date,snapshot:JSON.parse(row.snapshot_json)};
}
function quantity(row,v){
 check(int(v,1,1000000000)&&(!['each','pack'].includes(row.unit)||v%1000===0),'invalid_quantity');
}
function buildMovement(row,quantityAfterMilli,carryingCostAfterMinor){
 return {sku:row.sku,expectedRevision:row.revision,quantityAfterMilli,carryingCostAfterMinor};
}
function requireMethod(method){check(METHODS.has(method),'invalid_payment_method');}
function costPart(row,q){
 return row.carryingCostMinor===null?null:Number((BigInt(row.carryingCostMinor)*BigInt(q)+BigInt(row.availableMilli)/2n)/BigInt(row.availableMilli));
}
/** Unmounted D1 store. Only call from authenticated owner routing, with the
 * separately reviewed draft schema, lifecycle integration and feature gate.
 * All mutations are one transactional D1 batch. No Finance posting is implied. */
export async function recordVendorEvent({db,scope,request,now=new Date(),newId=()=>crypto.randomUUID()}){
 await authority(db,scope);
 check(exact(request,['kind','requestKey','sku','name','unit','unitPriceMinor','quantityMilli','costMinor','method','amountMinor','reason','lines','tenders','customerId','invoiceId','originalEventId','reorderMilli','openingMinor','countedMinor','offlineCapturedAt'])&&keyOk(request.requestKey),'invalid_event');
 const encoded=JSON.stringify(canonical(request));check(encoded.length<=24000,'invalid_event');
 const prior=await existing(db,scope,request.requestKey);if(prior)return replay(prior,scope,encoded);
 // Prior exact replays recover a committed receipt; all new records need a current period.
 check(await vendorSubscriptionCurrent(db,scope.tenantId),'vendor_subscription_inactive');
 const s=scope,kind=request.kind,k=request.requestKey;
 const products=await getProducts(db,s);check(products.length<=1000,'catalogue_limit');
 const row=products.find(x=>x.sku===request.sku);let snapshot,lines=[],create=null,invoiceId=null,reversalOf=null;
 switch(kind){
 case 'product':
  check(exact(request,['kind','requestKey','sku','name','unit','unitPriceMinor'])&&str(request.sku)&&str(request.name)&&UNITS.has(request.unit)&&int(request.unitPriceMinor,1,100000000)&&!row&&products.length<1000,'invalid_product');
  create=request;snapshot={kind,sku:request.sku,name:request.name,unit:request.unit,unitPriceMinor:request.unitPriceMinor};break;
 case 'receive':
  check(exact(request,['kind','requestKey','sku','quantityMilli','costMinor','method'])&&row&&int(request.costMinor)&&row.availableMilli+request.quantityMilli<=1000000000,'invalid_receipt');
  quantity(row,request.quantityMilli);requireMethod(request.method);
  lines=[buildMovement(row,row.availableMilli+request.quantityMilli,row.carryingCostMinor===null&&row.availableMilli>0?null:sum(row.carryingCostMinor??0,request.costMinor))];
  snapshot={kind,sku:row.sku,quantityMilli:request.quantityMilli,costMinor:request.costMinor,method:request.method,cashOutMinor:request.method==='cash'?request.costMinor:0,externalPendingMinor:request.method==='cash'?0:request.costMinor};break;
 case 'spoilage':
  check(exact(request,['kind','requestKey','sku','quantityMilli','reason'])&&row&&str(request.reason,300),'invalid_spoilage');
  quantity(row,request.quantityMilli);check(row.availableMilli>=request.quantityMilli,'stock_unavailable');
  {const cost=costPart(row,request.quantityMilli);lines=[buildMovement(row,row.availableMilli-request.quantityMilli,cost===null?null:row.carryingCostMinor-cost)];snapshot={kind,sku:row.sku,quantityMilli:request.quantityMilli,costMinor:cost,reason:request.reason};}break;
 case 'price':
  check(exact(request,['kind','requestKey','sku','unitPriceMinor','reorderMilli','reason'])&&row&&int(request.unitPriceMinor,1,100000000)&&int(request.reorderMilli,0,1000000000)&&str(request.reason,300),'invalid_price');
  if(request.reorderMilli>0)quantity(row,request.reorderMilli);
  snapshot={kind,sku:row.sku,expectedRevision:row.revision,previousPriceMinor:row.unitPriceMinor,unitPriceMinor:request.unitPriceMinor,reorderMilli:request.reorderMilli,reason:request.reason};break;
 case 'adjustment':
  check(exact(request,['kind','requestKey','sku','quantityMilli','costMinor','reason'])&&row&&(request.costMinor===null||int(request.costMinor))&&str(request.reason,300),'invalid_adjustment');
  quantity(row,request.quantityMilli);check(row.availableMilli+request.quantityMilli<=1000000000,'invalid_quantity');
  lines=[buildMovement(row,row.availableMilli+request.quantityMilli,request.costMinor===null||(row.carryingCostMinor===null&&row.availableMilli>0)?null:sum(row.carryingCostMinor??0,request.costMinor))];
  snapshot={kind,sku:row.sku,quantityMilli:request.quantityMilli,costMinor:request.costMinor,reason:request.reason};break;
 case 'return': {
  check(exact(request,['kind','requestKey','originalEventId','reason'])&&str(request.originalEventId)&&str(request.reason,300),'invalid_return');
  const source=await first(db,"SELECT snapshot_json FROM vendor_retail_events WHERE tenant_id=? AND location_id=? AND event_id=? AND kind='sale'",s.tenantId,s.locationId,request.originalEventId);
  check(source,'invalid_return');const sale=JSON.parse(source.snapshot_json),t=sale.totals;
  check(t.cashRecordedMinor===t.revenueMinor&&t.creditMinor===0&&t.externalPendingMinor===0,'cash_return_only');
  reversalOf=request.originalEventId;
  lines=sale.lines.map(l=>{const product=products.find(p=>p.sku===l.sku);check(product&&product.unit===l.unit&&product.availableMilli+l.quantityMilli<=1000000000,'invalid_return');
    return buildMovement(product,product.availableMilli+l.quantityMilli,l.costOfGoodsMinor===null||(product.carryingCostMinor===null&&product.availableMilli>0)?null:sum(product.carryingCostMinor??0,l.costOfGoodsMinor))});
  snapshot={kind,originalEventId:reversalOf,reason:request.reason,refundMinor:t.revenueMinor,costOfGoodsMinor:t.costOfGoodsMinor,cashOutMinor:t.revenueMinor,lines:sale.lines.map(l=>({sku:l.sku,quantityMilli:l.quantityMilli,costOfGoodsMinor:l.costOfGoodsMinor}))};break;}
 case 'cash_close': {
  check(exact(request,['kind','requestKey','openingMinor','countedMinor','reason'])&&int(request.openingMinor)&&int(request.countedMinor),'invalid_cash_close');
  const day=await readVendorDay({db,scope:s,now}),expectedMinor=sum(request.openingMinor,day.totals.netCashMovementMinor),varianceMinor=sum(request.countedMinor,-expectedMinor);
  check((request.reason===undefined&&varianceMinor===0)||str(request.reason,300),'cash_variance_reason_required');
  snapshot={kind,openingMinor:request.openingMinor,countedMinor:request.countedMinor,expectedMinor,varianceMinor,reason:request.reason??null,observedEvents:day.eventCount};break;}
 case 'expense':
  check(exact(request,['kind','requestKey','amountMinor','method','reason'])&&int(request.amountMinor,1)&&str(request.reason,300),'invalid_expense');requireMethod(request.method);
  snapshot={kind,amountMinor:request.amountMinor,method:request.method,reason:request.reason,cashOutMinor:request.method==='cash'?request.amountMinor:0,externalPendingMinor:request.method==='cash'?0:request.amountMinor};break;
 case 'sale':
  check(exact(request,['kind','requestKey','lines','tenders','customerId','invoiceId','offlineCapturedAt']),'invalid_sale');
  {const {kind:_,invoiceId:requestedInvoice,offlineCapturedAt,...input}=request;
   if(offlineCapturedAt!==undefined){check(typeof offlineCapturedAt==='string'&&offlineCapturedAt.length===24&&Number.isFinite(Date.parse(offlineCapturedAt))&&new Date(offlineCapturedAt).toISOString()===offlineCapturedAt,'invalid_offline_capture');check(!input.customerId&&!requestedInvoice&&Array.isArray(input.tenders)&&input.tenders.length===1&&input.tenders[0]?.method==='cash','offline_cash_sale_only');}
   const customer=input.customerId?await first(db,"SELECT id,tenant_id tenantId,status FROM finance_customers WHERE tenant_id=? AND id=?",s.tenantId,input.customerId):null;
   const result=prepareVendorSale({scope:s,catalogue:products,request:input,customer});
   if(result.totals.creditMinor>0){
    check(str(requestedInvoice)&&result.customerId,'canonical_credit_invoice_required');
    const inv=await first(db,"SELECT id FROM finance_invoices WHERE tenant_id=? AND id=? AND customer_id=? AND total_minor=? AND currency='BWP' AND status='issued'",s.tenantId,requestedInvoice,result.customerId,result.totals.creditMinor);
    check(inv,'canonical_credit_invoice_required');invoiceId=inv.id;
   }else check(requestedInvoice===undefined||requestedInvoice===null,'invalid_sale');
   lines=result.lines;
   snapshot={kind,currency:'BWP',customerId:result.customerId,lines:result.lines,tenders:result.tenders,totals:result.totals,financePostingAuthorized:false,invoiceIssued:false,linkedInvoiceId:invoiceId,...(offlineCapturedAt===undefined?{}:{offlineCapturedAt,offlineCaptureIsAdvisory:true})};}break;
 default:throw Object.assign(new Error('invalid_event_kind'),{code:'invalid_event_kind'});
 }
 const eventId=newId(),businessDate=dateNow(now);
 // Recheck inside the first statement of the atomic batch: an inactive period makes
 // event_id NULL (NOT NULL), aborting the event AND every product/stock/cash change.
 const statements=[db.prepare(`INSERT INTO vendor_retail_events(tenant_id,location_id,request_key,event_id,actor_id,kind,business_date,invoice_id,reversal_of,request_json,snapshot_json) VALUES(?,?,?,CASE WHEN ${CURRENT_SUBSCRIPTION} THEN ? ELSE NULL END,?,?,?,?,?,?,?)`).bind(s.tenantId,s.locationId,k,s.tenantId,eventId,s.actorId,kind,businessDate,invoiceId,reversalOf,encoded,JSON.stringify(snapshot))];
 if(create)statements.push(db.prepare('INSERT INTO vendor_retail_products(tenant_id,location_id,sku,name,unit,unit_price_minor,carrying_cost_minor) VALUES(?,?,?,?,?,?,0)').bind(s.tenantId,s.locationId,create.sku,create.name,create.unit,create.unitPriceMinor));
 for(const m of lines)statements.push(db.prepare('INSERT INTO vendor_retail_lines(tenant_id,location_id,request_key,sku,expected_revision,quantity_after_milli,carrying_cost_after_minor) VALUES(?,?,?,?,?,?,?)').bind(s.tenantId,s.locationId,k,m.sku,m.expectedRevision,m.quantityAfterMilli,m.carryingCostAfterMinor));
 try{const out=await db.batch(statements);check(out.every(x=>x.success===true),'vendor_commit_failed');}
 catch(error){const again=await existing(db,s,k);if(again)return replay(again,s,encoded);
  if(/NOT NULL constraint failed: vendor_retail_events\.event_id/i.test(String(error))&&!await vendorSubscriptionCurrent(db,s.tenantId))check(false,'vendor_subscription_inactive');
  if(/vendor_stock_conflict|vendor_invoice_changed|vendor_return_changed|vendor_cash_changed|unique|constraint/i.test(String(error)))throw Object.assign(new Error('vendor_conflict_refresh'),{code:'vendor_conflict_refresh'});throw error;}
 return {eventId,replayed:false,recorded:true,businessDate,snapshot};
}
export async function readVendorDay({db,scope,now=new Date()}){
 await authority(db,scope);const s=scope,businessDate=dateNow(now);
 const products=await getProducts(db,s);check(products.length<=1000,'catalogue_limit');
 const rows=await all(db,'SELECT event_id eventId,snapshot_json FROM vendor_retail_events WHERE tenant_id=? AND location_id=? AND business_date=? ORDER BY rowid LIMIT 5001',s.tenantId,s.locationId,businessDate);
 check(rows.length<=5000,'day_limit');
 const totals={salesMinor:0,costOfGoodsMinor:0,grossProfitMinor:0,purchaseMinor:0,expenseMinor:0,spoilageMinor:0,cashInMinor:0,cashOutMinor:0,creditSalesMinor:0,externalPendingInMinor:0,externalPendingOutMinor:0,netCashMovementMinor:0,estimatedOperatingProfitMinor:0};
 const add=(key,n)=>{totals[key]=totals[key]===null||n===null?null:sum(totals[key],n);};
 for(const row of rows){const e=JSON.parse(row.snapshot_json);
  if(e.kind==='sale'){add('salesMinor',e.totals.revenueMinor);add('costOfGoodsMinor',e.totals.costOfGoodsMinor);add('cashInMinor',e.totals.cashRecordedMinor);add('creditSalesMinor',e.totals.creditMinor);add('externalPendingInMinor',e.totals.externalPendingMinor);}
  if(e.kind==='return'){add('salesMinor',-e.refundMinor);add('costOfGoodsMinor',e.costOfGoodsMinor===null?null:-e.costOfGoodsMinor);add('cashOutMinor',e.refundMinor);}
  if(e.kind==='receive'){add('purchaseMinor',e.costMinor);add('cashOutMinor',e.cashOutMinor);add('externalPendingOutMinor',e.externalPendingMinor);}
  if(e.kind==='expense'){add('expenseMinor',e.amountMinor);add('cashOutMinor',e.cashOutMinor);add('externalPendingOutMinor',e.externalPendingMinor);}
  if(e.kind==='spoilage')add('spoilageMinor',e.costMinor);
 }
 totals.grossProfitMinor=totals.costOfGoodsMinor===null?null:sum(totals.salesMinor,-totals.costOfGoodsMinor);
 totals.netCashMovementMinor=sum(totals.cashInMinor,-totals.cashOutMinor);
 totals.estimatedOperatingProfitMinor=totals.grossProfitMinor===null||totals.spoilageMinor===null?null:sum(sum(totals.grossProfitMinor,-totals.expenseMinor),-totals.spoilageMinor);
 const lastClose=rows.findLastIndex(r=>JSON.parse(r.snapshot_json).kind==='cash_close');
 const cashClose=lastClose<0?null:{...JSON.parse(rows[lastClose].snapshot_json),stale:lastClose!==rows.length-1};
 return {businessDate,eventCount:rows.length,cashClose,products:products.map(p=>({...p,lowStock:p.availableMilli<=p.reorderMilli})),totals,events:rows.slice(-30).reverse().map(r=>({eventId:r.eventId,snapshot:JSON.parse(r.snapshot_json)})),financeReconciled:false};
}

/** Read-only, exact-match voice preview. No account or payment mutation.
 * Caller must enforce authenticated live session, feature and runtime gates.
 * The returned request has to go through the regular owner checkout. */
export async function previewVendorVoiceCashSale({db,auth,entry,requestKey}){
 check(auth?.role==='owner'&&str(auth.tenant_id)&&str(auth.user_id),'vendor_forbidden');
 check(exact(entry,['kind','description','amountMinor','location','product','quantityMilli'])&&entry.kind==='vendor_cash_sale'&&str(entry.description,240)&&str(entry.location)&&str(entry.product)&&int(entry.quantityMilli,1,1000000000)&&int(entry.amountMinor,1,100000000000)&&keyOk(requestKey),'invalid_voice_vendor_sale');
 const locations=await all(db,'SELECT id,name FROM operating_locations WHERE tenant_id=? AND active=1 ORDER BY name LIMIT 101',auth.tenant_id);
 check(locations.length<=100,'location_limit');
 const normalized=v=>v.toLowerCase();
 const matches=locations.filter(l=>normalized(l.name)===normalized(entry.location)||l.id===entry.location);
 check(matches.length===1,'voice_vendor_location_ambiguous');
 const location=matches[0],scope={tenantId:auth.tenant_id,actorId:auth.user_id,role:auth.role,locationId:location.id};
 await authority(db,scope);
 const catalogue=await getProducts(db,scope);
 check(catalogue.length<=1000,'catalogue_limit');
 const found=catalogue.filter(p=>normalized(p.name)===normalized(entry.product)||normalized(p.sku)===normalized(entry.product));
 check(found.length===1,'voice_vendor_product_ambiguous');
 const product=found[0],input={requestKey,lines:[{sku:product.sku,quantityMilli:entry.quantityMilli}],tenders:[{method:'cash',amountMinor:entry.amountMinor}]};
 const prepared=prepareVendorSale({scope,catalogue,request:input});
 return {tenantId:scope.tenantId,actorId:scope.actorId,locationId:location.id,locationName:location.name,productName:product.name,unit:product.unit,quantityMilli:entry.quantityMilli,amountMinor:prepared.totals.revenueMinor,request:{kind:'sale',...input}};
}
