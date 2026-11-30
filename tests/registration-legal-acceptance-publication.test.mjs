import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {REGISTRATION_LEGAL_VERSION,REGISTRATION_LEGAL_CONTENT,validRegistrationLegalAcceptance,registrationLegalAcceptanceValues} from '../shared/registration-legal-acceptance.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('approved notice date, exact content evidence and registration clients move together',()=>{
 assert.equal(REGISTRATION_LEGAL_VERSION,'2026-11-29');
 for(const [path,key] of [['public/terms/index.html','termsSha256'],['public/privacy/index.html','privacySha256']]){
  const html=read(path);
  assert.match(html,/<div class="meta">Version 1\.0 · Effective: 29 November 2026<\/div>/);
  assert.doesNotMatch(html,/proposed revision pending approval/);
  assert.equal(createHash('sha256').update(html).digest('hex'),REGISTRATION_LEGAL_CONTENT[key]);
 }
 for(const path of ['public/js/auth-portal.js','public/js/register-direct.js','public/register-direct.html']){
  assert.ok(read(path).includes('2026-11-29'),path);
  assert.ok(!read(path).includes('2026-10-14'),path);
 }
});
test('new registrations reject old consent and retain server-derived version/hash evidence',()=>{
 assert.equal(validRegistrationLegalAcceptance({accepted:true,version:'2026-10-14'}),false);
 assert.equal(validRegistrationLegalAcceptance({accepted:true,version:'2026-11-29'}),true);
 assert.equal(validRegistrationLegalAcceptance({accepted:false,version:'2026-11-29'}),false);
 const values=registrationLegalAcceptanceValues('server-tenant','server-user');
 assert.deepEqual(values,['server-tenant','server-user','2026-11-29','2026-11-29',REGISTRATION_LEGAL_CONTENT.termsSha256,REGISTRATION_LEGAL_CONTENT.privacySha256]);
});
