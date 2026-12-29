/**
 * Unmounted, pure retail sale preparation. Never posts finance transactions,
 * moves stock, issues receipts, authenticates or settles payment.
 * Caller must load authorized authoritative catalogue/customer rows in scope,
 * and commit the returned plan once, atomically with revision guards,
 * request key/payload uniqueness, Finance reconciliation and audit.
 * Integer thebe and thousandths of unit; weighted carrying-cost allocation,
 * half-up rounding. Unknown cost is null, never an invented zero.
 */
const MAX=BigInt(Number.MAX_SAFE_INTEGER);
const QUANTITY_LIMIT=1_000_000_000;
const METHODS=new Set(['cash','mobile_money','bank_transfer','credit']);
const UNITS=new Set(['each','pack','kg','litre','metre']);
const KEY=/^[A-Za-z0-9_-]{16,80}$/;
function requireCondition(ok,code){if(!ok)throw new TypeError(code);}
function object(v){return v!==null&&typeof v==='object'&&!Array.isArray(v);}
function keys(v,allowed){return object(v)&&Object.keys(v).every(k=>allowed.includes(k));}
function id(v){return typeof v==='string'&&v.length>0&&v.length<=120&&v===v.trim()&&!/[\u0000-\u001f\u007f]/u.test(v);}
function integer(v,min=0,max=Number.MAX_SAFE_INTEGER){return Number.isSafeInteger(v)&&v>=min&&v<=max;}
function checked(n){if(n>MAX||n< -MAX)throw new RangeError('amount_overflow');return Number(n);}
function roundRatio(n,d){return (n+d/2n)/d;}
function freeze(v){if(object(v)||Array.isArray(v)){for(const child of Object.values(v))freeze(child);Object.freeze(v);}return v;}
export function prepareVendorSale({scope,request,catalogue,customer=null}={}){
 requireCondition(object(scope)&&id(scope.tenantId)&&id(scope.locationId),'invalid_scope');
 requireCondition(keys(request,['requestKey','lines','tenders','customerId'])&&typeof request.requestKey==='string'&&KEY.test(request.requestKey),'invalid_request');
 requireCondition(Array.isArray(request.lines)&&request.lines.length>0&&request.lines.length<=100,'invalid_lines');
 requireCondition(Array.isArray(catalogue)&&catalogue.length<=10000,'invalid_catalogue');
 const bySku=new Map();
 for(const item of catalogue){
  requireCondition(object(item)&&item.tenantId===scope.tenantId&&item.locationId===scope.locationId&&id(item.sku)&&id(item.name)&&UNITS.has(item.unit)&&!bySku.has(item.sku),'invalid_catalogue_item');
  requireCondition(integer(item.availableMilli,0,QUANTITY_LIMIT)&&integer(item.revision,1)&&integer(item.unitPriceMinor,1)&&
   (item.carryingCostMinor===null||integer(item.carryingCostMinor)),'invalid_catalogue_values');
  requireCondition(item.availableMilli!==0||item.carryingCostMinor===0||item.carryingCostMinor===null,'invalid_empty_stock_cost');
  requireCondition(!['each','pack'].includes(item.unit)||item.availableMilli%1000===0,'invalid_stock_units');
  bySku.set(item.sku,item);
 }
 const seen=new Set();let revenue=0n,cost=0n,known=true;
 const lines=request.lines.map(line=>{
  requireCondition(keys(line,['sku','quantityMilli'])&&id(line.sku)&&integer(line.quantityMilli,1,QUANTITY_LIMIT)&&!seen.has(line.sku),'invalid_line');
  seen.add(line.sku);const row=bySku.get(line.sku);
  requireCondition(row&&line.quantityMilli<=row.availableMilli,'stock_unavailable');
  requireCondition(!['each','pack'].includes(row.unit)||line.quantityMilli%1000===0,'invalid_sale_units');
  const amount=roundRatio(BigInt(row.unitPriceMinor)*BigInt(line.quantityMilli),1000n);
  requireCondition(amount>0n,'zero_line_total');
  revenue+=amount;const quantityAfterMilli=row.availableMilli-line.quantityMilli;
  const allocated=row.carryingCostMinor===null?null:roundRatio(BigInt(row.carryingCostMinor)*BigInt(line.quantityMilli),BigInt(row.availableMilli));
  if(allocated===null)known=false;else cost+=allocated;
  return {sku:row.sku,name:row.name,unit:row.unit,quantityMilli:line.quantityMilli,expectedRevision:row.revision,unitPriceMinor:row.unitPriceMinor,revenueMinor:checked(amount),costOfGoodsMinor:allocated===null?null:checked(allocated),quantityAfterMilli,carryingCostAfterMinor:allocated===null?null:checked(BigInt(row.carryingCostMinor)-allocated)};
 });
 requireCondition(Array.isArray(request.tenders)&&request.tenders.length>=1&&request.tenders.length<=METHODS.size,'invalid_tenders');
 const used=new Set();let cash=0n,external=0n,credit=0n;
 const tenders=request.tenders.map(t=>{
  requireCondition(keys(t,['method','amountMinor'])&&METHODS.has(t.method)&&!used.has(t.method)&&integer(t.amountMinor,1),'invalid_tender');
  used.add(t.method);const amount=BigInt(t.amountMinor);
  if(t.method==='cash')cash+=amount;else if(t.method==='credit')credit+=amount;else external+=amount;
  return {method:t.method,amountMinor:t.amountMinor,state:t.method==='cash'?'cash_recorded_intent':t.method==='credit'?'credit_intent':'pending_verification'};
 });
 requireCondition(cash+external+credit===revenue,'tender_total_mismatch');
 let customerId=null;
 if(request.customerId!==undefined&&request.customerId!==null){
  requireCondition(id(request.customerId)&&object(customer)&&customer.tenantId===scope.tenantId&&customer.id===request.customerId&&customer.status==='active','invalid_customer');
  customerId=customer.id;
 }
 requireCondition(credit===0n||customerId!==null,'credit_requires_customer');
 return freeze({kind:'vendor_sale_preparation',currency:'BWP',tenantId:scope.tenantId,locationId:scope.locationId,requestKey:request.requestKey,customerId,
  posted:false,receiptIssued:false,financePostingAuthorized:false,lines,tenders,
  totals:{revenueMinor:checked(revenue),costOfGoodsMinor:known?checked(cost):null,grossProfitMinor:known?checked(revenue-cost):null,cashRecordedMinor:checked(cash),externalPendingMinor:checked(external),creditMinor:checked(credit)}});
}
