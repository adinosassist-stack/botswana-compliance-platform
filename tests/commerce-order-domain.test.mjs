import test from 'node:test';
import assert from 'node:assert/strict';
import {priceOrder} from '../server/commerce-order-domain.mjs';
const line={sku:'RICE',quantity:2,unitPrice:4000,unitVariableCost:3600};
test('exact 10 percent floor and integer totals',()=>{const r=priceOrder([line]);assert.equal(r.revenueMinor,8000);assert.equal(r.contributionMinor,800);assert.equal(r.marginBps,1000);});
test('reject below floor',()=>assert.throws(()=>priceOrder([{...line,unitVariableCost:3601}]),/Margin/));
test('reject duplicate SKU',()=>assert.throws(()=>priceOrder([line,line])));
test('reject invalid quantity and empty basket',()=>{for(const quantity of [0,-1,1.5,NaN])assert.throws(()=>priceOrder([{...line,quantity}]));assert.throws(()=>priceOrder([]));});
test('configurable margin floor',()=>assert.equal(priceOrder([{...line,unitVariableCost:3800}],500).marginBps,500));
