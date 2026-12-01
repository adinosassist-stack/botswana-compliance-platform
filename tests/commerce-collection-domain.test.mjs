import test from 'node:test';
import assert from 'node:assert/strict';
import {issueCollectionCredential as issue,verifyCollectionCredential as verify} from '../server/commerce-collection-domain.mjs';
const secret=Buffer.alloc(32,7),scope={tenantId:'t',orderId:'o',pointId:'g'};
test('valid credential and no plaintext stored',()=>{const {token,record}=issue(secret,scope,100,50);assert.equal(verify(secret,scope,record,token,120),true);assert.equal(JSON.stringify(record).includes(token),false);});
test('expiry and consumed state',()=>{const {token,record}=issue(secret,scope,100,50);assert.equal(verify(secret,scope,record,token,150),false);assert.equal(verify(secret,scope,{...record,consumed:true},token,120),false);});
test('rejects wrong scope and token',()=>{const {token,record}=issue(secret,scope,100,50);for(const key of Object.keys(scope))assert.equal(verify(secret,{...scope,[key]:'other'},record,token,120),false);assert.equal(verify(secret,scope,record,'x'.repeat(43),120),false);});
test('rejects tampered expiry and wrong key',()=>{const {token,record}=issue(secret,scope,100,50);assert.equal(verify(secret,scope,{...record,expiresAt:200},token,120),false);assert.equal(verify(Buffer.alloc(32,8),scope,record,token,120),false);});
