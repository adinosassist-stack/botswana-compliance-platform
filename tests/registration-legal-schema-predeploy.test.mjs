import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {REGISTRATION_LEGAL_SCHEMA_QUERY,verifyRegistrationLegalSchema,verifyRemoteRegistrationLegalSchema} from '../scripts/verify-registration-legal-schema.mjs';
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../cloudflare/migrations/20261129_registration_legal_acceptance.sql',import.meta.url),'utf8'));
const rows=db.prepare(REGISTRATION_LEGAL_SCHEMA_QUERY).all();db.close();
test('predeploy rejects absent, duplicated, mutated or incomplete consent schema',()=>{
 assert.equal(verifyRegistrationLegalSchema(rows).registrationLegalSchemaReady,true);
 for(const changed of [[],rows.slice(0,1),[...rows,rows[0]],rows.map(r=>({...r,sql:r.sql.replace('accepted=1','accepted=0')}))])assert.throws(()=>verifyRegistrationLegalSchema(changed),/unqualified/);
});
test('remote gate issues only its fixed metadata SELECT and fails closed on refusals',async()=>{
 const params={accountId:'a'.repeat(32),databaseId:'11111111-1111-4111-8111-111111111111',token:'offline-test-token'};
 let calls=0;
 const fetchImpl=async(url,options)=>{calls++;assert.equal(options.method,'POST');assert.equal(options.redirect,'error');assert.ok(url.endsWith('/query'));assert.equal(JSON.parse(options.body).sql,REGISTRATION_LEGAL_SCHEMA_QUERY);assert.ok(REGISTRATION_LEGAL_SCHEMA_QUERY.startsWith('SELECT '));return {ok:true,json:async()=>({success:true,result:[{success:true,results:rows}]})}};
 assert.equal((await verifyRemoteRegistrationLegalSchema({...params,fetchImpl})).registrationLegalSchemaReady,true);assert.equal(calls,1);
 await assert.rejects(verifyRemoteRegistrationLegalSchema({...params,fetchImpl:async()=>({ok:false})}),/read_failed/);
 await assert.rejects(verifyRemoteRegistrationLegalSchema({...params,fetchImpl:async()=>({ok:true,json:async()=>({success:true,result:[{success:true,results:[]}]})})}),/unqualified/);
 await assert.rejects(verifyRemoteRegistrationLegalSchema({...params,accountId:'invalid',fetchImpl}),/credentials_missing/);assert.equal(calls,1);
});
test('protected deployment checks exact consent schema before secrets file and Worker write',()=>{
 const workflow=readFileSync(new URL('../.github/workflows/deploy-production.yml',import.meta.url),'utf8');
 const call=workflow.indexOf('node scripts/verify-registration-legal-schema.mjs');
 assert.ok(call>workflow.indexOf('- name: Deploy exact candidate to Cloudflare'));
 assert.ok(call<workflow.indexOf("const coreNames = ["));
 assert.ok(call<workflow.indexOf('node "$WRANGLER_JS" deploy --secrets-file'));
});
