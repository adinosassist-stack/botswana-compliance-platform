import {priceOrder} from './commerce-order-domain.mjs';
import {createHash} from 'node:crypto';
// Caller must supply authenticated identity and transaction-scoped catalogue,
// cycle and collection point records. No persistence or payment side effects.
export function prepareCheckout({identity,request,catalogue,cycle,point,now}) {
 const valid=v=>typeof v==='string'&&v.trim().length>0&&v.length<=128;
 if(!valid(identity?.tenantId)||!valid(identity?.customerId)||!valid(request?.idempotencyKey)||!valid(request?.cycleId)||!valid(request?.pointId)) throw new Error('Invalid checkout scope');
 const tenantId=identity.tenantId;
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(cycle?.opensAt)||!Number.isSafeInteger(cycle?.closesAt)||cycle.tenantId!==tenantId||cycle.cycleId!==request.cycleId||now<cycle.opensAt||now>=cycle.closesAt) throw new Error('Cycle unavailable');
 if(point?.tenantId!==tenantId||point.pointId!==request.pointId||point.active!==true) throw new Error('Collection point unavailable');
 if(!Array.isArray(request.lines)||!request.lines.length||request.lines.length>200||!Array.isArray(catalogue)) throw new Error('Invalid basket');
 const products=new Map();
 for(const p of catalogue){if(p.tenantId!==tenantId||!valid(p.sku)||products.has(p.sku))throw new Error('Invalid catalogue scope');products.set(p.sku,p);}
 const lines=request.lines.map(l=>{const p=products.get(l.sku);if(!p||p.active!==true)throw new Error('Product unavailable');return {sku:p.sku,quantity:l.quantity,unitPrice:p.priceMinor,unitVariableCost:p.variableCostMinor};});
 const priced=priceOrder(lines,1000);
 const fingerprint=createHash('sha256').update(JSON.stringify([request.cycleId,request.pointId,priced.lines.map(l=>[l.sku,l.quantity]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)])).digest('hex');
 return {tenantId,customerId:identity.customerId,cycleId:request.cycleId,pointId:request.pointId,idempotencyKey:request.idempotencyKey,fingerprint,status:'pending_payment',createdAt:now,...priced};
}
