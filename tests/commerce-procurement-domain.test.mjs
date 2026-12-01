import test from 'node:test';
import assert from 'node:assert/strict';
import {consolidatePaidOrders as run} from '../server/commerce-procurement-domain.mjs';
const order={tenantId:'t',cycleId:'c',orderId:'1',pointId:'g',status:'paid',lines:[{sku:'rice',quantity:2}]};
test('aggregates paid orders only',()=>assert.deepEqual(run([order,{...order,orderId:'2'},{...order,orderId:'3',status:'pending_payment'}],'t','c').lines,[{pointId:'g',sku:'rice',quantity:4}]));
test('rejects foreign tenant or cycle',()=>{assert.throws(()=>run([{...order,tenantId:'x'}],'t','c'));assert.throws(()=>run([{...order,cycleId:'x'}],'t','c'));});
test('rejects duplicate paid order',()=>assert.throws(()=>run([order,order],'t','c')));
test('keeps collection points separate',()=>assert.equal(run([order,{...order,orderId:'2',pointId:'p'}],'t','c').lines.length,2));
test('rejects invalid quantities',()=>assert.throws(()=>run([{...order,lines:[{sku:'rice',quantity:-1}]}],'t','c')));
