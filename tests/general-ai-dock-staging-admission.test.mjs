import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,generateKeyPairSync,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {exchangeDockStagingInvitation, handleDockStagingAdmission, authorizeHostedDocumentTester} from '../cloudflare/src/general-ai-dock-staging-admission.js';

test('Dock invitation keeps its original expiry and redeems at most once', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../cloudflare/schema/dock-hosted-staging-auth-candidate.sql', import.meta.url), 'utf8'));
    const fixture = 'dock-fixture-' + 'a'.repeat(32);
    const user = fixture + '-user';
    const tenant = fixture + '-tenant';
    const secret = 's'.repeat(64);
    const ticket = 'dock-test-' + 'b'.repeat(64);
    const hash = value => createHmac('sha256', secret).update(value).digest('hex');
    const env = {
      APP_ENV: 'staging',
      DOCK_STAGING_ADMISSION_ENABLED: 'true',
      DOCK_RESEARCH_FIXTURE_USER_ID: user,
      DOCK_RESEARCH_FIXTURE_TENANT_ID: tenant,
      SESSION_SECRET: secret,
      DB: {prepare: sql => ({bind: (...args) => ({first: async () => db.prepare(sql).get(...args)})})},
    };
    db.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run(tenant, 'Test');
    db.prepare('INSERT INTO users(id,email,display_name) VALUES(?,?,?)').run(user, 'fixture@example.invalid', 'Test');
    db.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(tenant, user);
    db.prepare(`INSERT INTO sessions(token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,expires_at)
      VALUES(?,?,?,?,'owner',?,0,datetime('now','+10 minutes'))`).run(hash(ticket), 'test', user, tenant, 'c'.repeat(64));

    const expiry = db.prepare('SELECT expires_at FROM sessions').get().expires_at;
    assert.equal(await exchangeDockStagingInvitation({...env, APP_ENV: 'production'}, ticket), null);
    const attempts = await Promise.all([exchangeDockStagingInvitation(env, ticket), exchangeDockStagingInvitation(env, ticket)]);
    const sessions = attempts.filter(Boolean);
    assert.equal(sessions.length, 1);
    const row = db.prepare('SELECT token_hash,expires_at FROM sessions').get();
    assert.equal(row.token_hash, hash(sessions[0].cookie));
    assert.equal(row.expires_at, expiry);
    db.prepare("UPDATE sessions SET token_hash=?,created_at=datetime('now','-10 minutes'),expires_at=datetime('now','-1 minute')").run(hash(ticket));
    assert.equal(await exchangeDockStagingInvitation(env, ticket), null);
  } finally {
    db.close();
  }
});

test('Dock sign-in requires Cloudflare Access even when admission is enabled', async () => {
  const origin = 'https://dock-staging.thebedesk.com';
  const response = await handleDockStagingAdmission(new Request(origin + '/dock-staging/sign-in'), {
    APP_ENV: 'staging',
    DOCK_STAGING_ADMISSION_ENABLED: 'true',
    DOCK_STAGING_WORKSPACE_ORIGIN: origin,
    DOCK_STAGING_ACCESS_TEAM_ORIGIN: 'https://test.cloudflareaccess.com',
    DOCK_STAGING_ACCESS_AUD: 'test-dock-audience',
  });
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('hosted document admission requires the exact signed human identity and one-use server-side ticket', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../cloudflare/schema/dock-hosted-staging-auth-candidate.sql', import.meta.url), 'utf8'));
    const fixture='dock-fixture-'+'d'.repeat(32), user=fixture+'-user', tenant=fixture+'-tenant';
    const secret='s'.repeat(64), ticket='dock-test-'+'e'.repeat(64);
    const hash=value=>createHmac('sha256',secret).update(value).digest('hex');
    const origin='https://dock-staging.thebedesk.com', issuer='https://test.cloudflareaccess.com', aud='a'.repeat(64);
    const email='tester@example.invalid';
    const env={APP_ENV:'staging',DOCK_STAGING_PROVIDER:'openai-document',DOCK_STAGING_ADMISSION_ENABLED:'true',
      DOCK_STAGING_WORKSPACE_ORIGIN:origin,DOCK_STAGING_ACCESS_TEAM_ORIGIN:issuer,DOCK_STAGING_ACCESS_AUD:aud,
      DOCK_DOCUMENT_WINDOW_DEADLINE:String(Date.now()+300000),DOCK_DOCUMENT_WINDOW_TESTER_EMAIL:email,
      DOCK_DOCUMENT_WINDOW_INVITATION:ticket,THEBE_GENERAL_AI_RESEARCH_ENABLED:'false',THEBE_LIVE_VOICE_ENABLED:'false',
      THEBE_AI_STAGING_PERSISTED_DRAFTS_ENABLED:'true',THEBE_GENERAL_AI_DOCUMENTS_ENABLED:'true',
      THEBE_AI_STAGING_PDF_DOWNLOAD_ENABLED:'true',DOCK_RESEARCH_FIXTURE_USER_ID:user,
      DOCK_RESEARCH_FIXTURE_TENANT_ID:tenant,SESSION_SECRET:secret,
      DB:{prepare:sql=>({bind:(...args)=>({first:async()=>db.prepare(sql).get(...args)})})}};
    db.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run(tenant,'Test');
    db.prepare('INSERT INTO users(id,email,display_name) VALUES(?,?,?)').run(user,'document@example.invalid','Test');
    db.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(tenant,user);
    db.prepare(`INSERT INTO sessions(token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,expires_at)
      VALUES(?,?,?,?,'owner',?,0,datetime('now','+4 minutes'))`).run(hash(ticket),'document-test',user,tenant,'c'.repeat(64));
    const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
    const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
    const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
    const claims={iss:issuer,aud:[aud],sub:'human-test',email,exp:Math.floor(Date.now()/1000)+300};
    const jwt=overrides=>{
      const body=encode({alg:'RS256',kid:jwk.kid})+'.'+encode({...claims,...overrides});
      return body+'.'+sign('RSA-SHA256',Buffer.from(body),privateKey).toString('base64url');
    };
    const fetchImpl=async url=>{
      assert.equal(url,issuer+'/cdn-cgi/access/certs');
      return Response.json({keys:[jwk]});
    };
    const request=(token,form,extra={})=>new Request(origin+'/dock-staging/sign-in',{
      method:form===undefined?'GET':'POST',
      headers:{'cf-access-jwt-assertion':token,origin,'sec-fetch-site':'same-origin',
        'content-type':'application/x-www-form-urlencoded',...extra},body:form});
    const call=(req,overrides={})=>handleDockStagingAdmission(req,{...env,...overrides},{fetchImpl});
    assert.equal(authorizeHostedDocumentTester(env,claims),true);
    for(const changed of [{email:'other@example.invalid'},{sub:''},{email:undefined},{common_name:'machine'},{service_token_id:'machine'}]){
      assert.equal((await call(request(jwt(changed)))).status,404);
    }
    assert.equal((await call(request(jwt(),undefined),{DOCK_DOCUMENT_WINDOW_DEADLINE:String(Date.now()-1)})).status,404);
    assert.equal((await call(request(jwt(),undefined),{DOCK_DOCUMENT_WINDOW_TESTER_EMAIL:undefined})).status,404);
    assert.equal((await call(request(jwt(),undefined),{DOCK_DOCUMENT_WINDOW_INVITATION:undefined})).status,404);
    const page=await call(request(jwt()));
    assert.equal(page.status,200);
    const html=await page.text();
    assert.match(html,/Sign in to synthetic test account/);
    assert.equal(html.includes(ticket),false);
    assert.equal((await call(request(jwt(),'ticket='+ticket))).status,401);
    assert.equal((await call(request(jwt(),'admit=1',{origin:'https://other.example'}))).status,403);
    assert.equal((await call(request(jwt(),'admit=1'),{DOCK_DOCUMENT_WINDOW_DEADLINE:String(Date.now()+10000)})).status,401);
    const results=await Promise.all([call(request(jwt(),'admit=1')),call(request(jwt(),'admit=1'))]);
    assert.deepEqual(results.map(result=>result.status).sort(),[303,401]);
    const accepted=results.find(result=>result.status===303);
    assert.equal(accepted.headers.get('location'),'/app/');
    assert.match(accepted.headers.get('set-cookie'),/^__Host-bw_session=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Expires=/);
    assert.equal(accepted.headers.get('set-cookie').includes(ticket),false);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,1);
    assert.notEqual(db.prepare('SELECT token_hash FROM sessions').get().token_hash,hash(ticket));
  } finally {db.close();}
});
