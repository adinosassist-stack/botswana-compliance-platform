import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

// Run only after the workflow verifies the exact sealed candidate. No network,
// real bindings, credentials, provider calls or Cloudflare configuration.
const root=process.env.THEBE_RELEASE_747_CANDIDATE;
assert.ok(root, 'verified candidate checkout required');
const {productionExportStorageReady, PRODUCTION_PDF_ORIGIN,
  PRODUCTION_EXPORT_DATABASE, PRODUCTION_EXPORT_BUCKET} =
  await import(pathToFileURL(resolve(root,'cloudflare/src/ai-export-production-storage-profile.js')));
const never=()=>{throw Error('offline metadata predicate must not use storage');};
const fake={DB:{prepare:never}, AI_EXPORT_DB:{prepare:never}, EVIDENCE:{},
  EXPORTS:Object.fromEntries(['put','get','head','delete','list'].map(k=>[k,never]))};
const prodFixture={...fake, APP_ENV:'production', PUBLIC_ORIGIN:PRODUCTION_PDF_ORIGIN,
  AI_EXPORT_PRODUCTION_DATABASE_ID:PRODUCTION_EXPORT_DATABASE, AI_EXPORT_PRODUCTION_BUCKET:PRODUCTION_EXPORT_BUCKET};
const stageFixture={...fake, APP_ENV:'staging', PUBLIC_ORIGIN:'https://dock-staging.thebedesk.com',
  AI_EXPORT_PRODUCTION_DATABASE_ID:'f962cc50-9cdb-4a20-a6ad-1b378c39f6ad',
  AI_EXPORT_PRODUCTION_BUCKET:'bw-ai-exports-production-compatible-staging'};

test('synthetic staging profile cannot admit exact sealed production-only storage',()=>{
  assert.equal(productionExportStorageReady(stageFixture),false);
  assert.equal(productionExportStorageReady({...prodFixture, APP_ENV:'staging'}),false);
  assert.equal(productionExportStorageReady({...prodFixture, PUBLIC_ORIGIN:stageFixture.PUBLIC_ORIGIN}),false);
});
test('even correct-looking metadata fails with isolated staging database or bucket',()=>{
  assert.equal(productionExportStorageReady({...prodFixture,AI_EXPORT_PRODUCTION_DATABASE_ID:stageFixture.AI_EXPORT_PRODUCTION_DATABASE_ID}),false);
  assert.equal(productionExportStorageReady({...prodFixture,AI_EXPORT_PRODUCTION_BUCKET:stageFixture.AI_EXPORT_PRODUCTION_BUCKET}),false);
});
test('local fake control distinguishes identity denial from an always-false predicate',()=>{
  assert.equal(productionExportStorageReady(prodFixture),true);
  assert.equal(productionExportStorageReady({...prodFixture, AI_EXPORT_DB:prodFixture.DB}),false);
  assert.equal(productionExportStorageReady({...prodFixture, EXPORTS:prodFixture.EVIDENCE}),false);
});
