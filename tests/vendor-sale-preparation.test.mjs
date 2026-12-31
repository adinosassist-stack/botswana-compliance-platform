import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareVendorSale} from '../server/vendor-sale-preparation.mjs';
const scope={tenantId:'tenant-a',locationId:'market-a'};
const tomato={...scope,sku:'tomato',name:'Tomato',unit:'each',availableMilli:100000,carryingCostMinor:15000,unitPriceMinor:200,revision:7};
const customer={tenantId:'tenant-a',id:'customer-a',status:'active'};
const request={requestKey:'vendor-sale-demo-0001',lines:[{sku:'tomato',quantityMilli:5000}],tenders:[{method:'cash',amountMinor:1000}]};
const run=(change={},catalogue=[tomato],debtor=null,auth=scope)=>prepareVendorSale({scope:auth,request:{...request,...change},catalogue,customer:debtor});
test('five tomatoes: anonymous sale, exact cost and remaining stock, no posting',()=>{
 const r=run();
 assert.deepEqual(r.totals,{revenueMinor:1000,costOfGoodsMinor:750,grossProfitMinor:250,cashRecordedMinor:1000,externalPendingMinor:0,creditMinor:0});
 assert.equal(r.lines[0].quantityAfterMilli,95000);
 assert.equal(r.lines[0].carryingCostAfterMinor,14250);
 assert.equal(r.lines[0].expectedRevision,7);
 assert.equal(r.customerId,null);
 assert.equal(r.posted,false);
 assert.equal(r.receiptIssued,false);
 assert.equal(r.financePostingAuthorized,false);
 assert.equal(r.lines[0].unitPriceMinor,200);
});
test('negative margin permitted without modifying commerce floor',()=>{
 const r=run({},[{...tomato,carryingCostMinor:30000}]);
 assert.equal(r.totals.grossProfitMinor,-500);
});
test('fractional weighted units round half up and conserve stock cost across depletion',()=>{
 const item={...tomato,unit:'kg',availableMilli:1500,carryingCostMinor:100,unitPriceMinor:333};
 const first=run({lines:[{sku:'tomato',quantityMilli:500}],tenders:[{method:'cash',amountMinor:167}]},[item]);
 assert.equal(first.totals.costOfGoodsMinor,33);
 assert.equal(first.lines[0].carryingCostAfterMinor,67);
 const next=run({requestKey:'vendor-sale-demo-0002',lines:[{sku:'tomato',quantityMilli:1000}],tenders:[{method:'cash',amountMinor:333}]},[{...item,availableMilli:1000,carryingCostMinor:67,revision:8}]);
 assert.equal(next.totals.costOfGoodsMinor,67);
 assert.equal(next.lines[0].carryingCostAfterMinor,0);
});
test('unknown costs never appear as zero profit or a fabricated cost',()=>{
 const r=run({},[{...tomato,carryingCostMinor:null}]);
 assert.equal(r.totals.costOfGoodsMinor,null);
 assert.equal(r.totals.grossProfitMinor,null);
 assert.equal(r.lines[0].carryingCostAfterMinor,null);
});
test('split tender: only cash counted, external pending, credit binds active debtor',()=>{
 const r=run({customerId:customer.id,tenders:[{method:'cash',amountMinor:400},{method:'mobile_money',amountMinor:300},{method:'credit',amountMinor:300}]},[tomato],customer);
 assert.deepEqual(r.totals,{revenueMinor:1000,costOfGoodsMinor:750,grossProfitMinor:250,cashRecordedMinor:400,externalPendingMinor:300,creditMinor:300});
 assert.equal(r.customerId,customer.id);
 assert.equal(r.tenders.find(t=>t.method==='mobile_money').state,'pending_verification');
});
test('bank transfer is pending, never confirmed by supplied reference',()=>{
 const r=run({tenders:[{method:'bank_transfer',amountMinor:1000}]});
 assert.equal(r.totals.externalPendingMinor,1000);
 assert.equal(r.tenders[0].state,'pending_verification');
 assert.throws(()=>run({tenders:[{method:'bank_transfer',amountMinor:1000,verified:true}]}));
});
test('credit requires exact, tenant-matching, active debtor',()=>{
 const change={customerId:customer.id,tenders:[{method:'credit',amountMinor:1000}]};
 for(const c of [null,{...customer,id:'other'},{...customer,tenantId:'tenant-b'},{...customer,status:'inactive'}])assert.throws(()=>run(change,[tomato],c));
 assert.throws(()=>run({tenders:[{method:'credit',amountMinor:1000}]}));
});
test('rejects forged scope, SKU, prices, duplicate SKUs and quantity errors',()=>{
 for(const cat of [[{...tomato,tenantId:'tenant-b'}],[{...tomato,locationId:'other'}],[tomato,tomato],[{...tomato,revision:0}],[{...tomato,carryingCostMinor:-1}]])assert.throws(()=>run({},cat));
 for(const lines of [[{sku:'missing',quantityMilli:1000}],[{sku:'tomato',quantityMilli:101000}],[{sku:'tomato',quantityMilli:1}],[{sku:'tomato',quantityMilli:0}],[{sku:'tomato',quantityMilli:5000,unitPriceMinor:1}],[request.lines[0],request.lines[0]]])assert.throws(()=>run({lines}));
 assert.throws(()=>run({tenantId:'tenant-b'}));
});
test('rejects invalid money, invalid request keys, duplicate tenders and unsafe totals',()=>{
 for(const tenders of [[{method:'cash',amountMinor:999}],[{method:'cash',amountMinor:1001}],[{method:'cash',amountMinor:-1}],[{method:'cash',amountMinor:1000.5}],[{method:'cash',amountMinor:500},{method:'cash',amountMinor:500}],[{method:'gift',amountMinor:1000}]])assert.throws(()=>run({tenders}));
 assert.throws(()=>run({requestKey:'bad'}));
 assert.throws(()=>run({},[{...tomato,unitPriceMinor:Number.MAX_SAFE_INTEGER}]));
});
test('same inputs produce deterministic, deeply frozen intent; no input mutation',()=>{
 const original=JSON.stringify([scope,request,tomato]);
 const a=run(),b=run();
 assert.deepEqual(a,b);
 assert.ok(Object.isFrozen(a)&&Object.isFrozen(a.lines)&&Object.isFrozen(a.lines[0])&&Object.isFrozen(a.totals));
 assert.equal(JSON.stringify([scope,request,tomato]),original);
});

test('mixed SKU basket rounds per line and keeps each expected revision',()=>{
 const onion={...tomato,sku:'onion',name:'Onion',availableMilli:30000,carryingCostMinor:2400,unitPriceMinor:120,revision:4};
 const r=run({lines:[{sku:'tomato',quantityMilli:1000},{sku:'onion',quantityMilli:2000}],tenders:[{method:'cash',amountMinor:440}]},[tomato,onion]);
 assert.equal(r.totals.revenueMinor,440);
 assert.equal(r.totals.costOfGoodsMinor,310);
 assert.equal(r.totals.grossProfitMinor,130);
 assert.deepEqual(r.lines.map(x=>[x.sku,x.expectedRevision,x.quantityAfterMilli]),[['tomato',7,99000],['onion',4,28000]]);
});
test('rounding cannot leak any carrying-cost balance on complete stock depletion',()=>{
 for(let quantity=1;quantity<=37;quantity++){
  let remaining=quantity*1000,carrying=137;
  for(let i=0;i<quantity;i++){
   const p=run({lines:[{sku:'tomato',quantityMilli:1000}],tenders:[{method:'cash',amountMinor:200}]},[{...tomato,availableMilli:remaining,carryingCostMinor:carrying,revision:i+1}]);
   assert.equal(p.totals.costOfGoodsMinor+p.lines[0].carryingCostAfterMinor,carrying);
   carrying=p.lines[0].carryingCostAfterMinor;remaining=p.lines[0].quantityAfterMilli;
  }
  assert.equal(carrying,0);assert.equal(remaining,0);
 }
});
