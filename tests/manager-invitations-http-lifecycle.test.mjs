import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pbkdf2Sync,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import worker from '../cloudflare/src/worker.js';
test('synthetic Manager lifecycle and fixture cleanup through Worker HTTP', async t => {
  const sql=new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../cloudflare/manager-standalone-synthetic-schema-review.sql', import.meta.url), 'utf8'));
  function statement(query,params=[]){
   return {query,params,bind(...v){return statement(query,v);},
   async all(){return {success:true,results:sql.prepare(query).all(...params)};},
   async first(){return sql.prepare(query).get(...params)??null;},
   async run(){const x=sql.prepare(query).run(...params);return {success:true,meta:{changes:x.changes,last_row_id:x.lastInsertRowid}};}};
  }
  const DB={prepare:statement,async batch(rows){
   sql.exec('BEGIN IMMEDIATE');
   try{const r=[];for(const x of rows)r.push(sql.prepare(x.query).columns().length?await x.all():await x.run());sql.exec('COMMIT');return r;}
   catch(e){sql.exec('ROLLBACK');throw e;}
  }};
  const host='https://manager-staging.thebedesk-test.win', passwd=randomBytes(24).toString('hex'), salt=randomBytes(16);
  const tenant=randomUUID(), owner=randomUUID(), assigned=randomUUID(), foreign=randomUUID(), other=randomUUID();
  const ownerEmail='synthetic-owner@example.invalid', managerEmail='synthetic-manager@example.invalid';
  const hash=['pbkdf2','100000',salt.toString('base64'),pbkdf2Sync(passwd,salt,100000,32,'sha256').toString('base64')].join('$');
  const seed=(q,...p)=>sql.prepare(q).run(...p);
  seed('INSERT INTO tenants(id,name) VALUES (?,?),(?,?)',tenant,'Synthetic Manager',foreign,'Separate synthetic tenant');
  seed('INSERT INTO users(id,email,password_hash,onboarding_complete) VALUES (?,?,?,1)',owner,ownerEmail,hash);
  seed("INSERT INTO memberships(tenant_id,user_id,role) VALUES (?,?,'owner')",tenant,owner);
  seed("INSERT INTO operating_locations (id,tenant_id,name,town) VALUES (?,?,'Gaborone','Gaborone'),(?,?,'Maun','Maun')",assigned,tenant,other,foreign);
  const env={DB,APP_ENV:'staging',SESSION_SECRET:randomBytes(32).toString('hex'),PUBLIC_ORIGIN:host,PUBLIC_APP_URL:host,MANAGER_INVITATIONS_PRIVATE_STAGING_ENABLED:'true',MANAGER_INVITATIONS_SCHEMA_READY:'true',MANAGER_INVITATIONS_ACCESS_READY:'true',MANAGER_ACCESS_REQUESTS_ENABLED:'true',MANAGER_ACCESS_PROVISIONING_ENABLED:'false'};
  const ctx={waitUntil(p){p.catch(()=>{});},passThroughOnException(){}};
  async function request(path,{data,session}={}){
   const headers={origin:host,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'};
   if(session)Object.assign(headers,{cookie:session.cookie,'x-csrf-token':session.body.csrfToken});
   const response=await worker.fetch(new Request(host+path,{method:data?'POST':'GET',headers,body:data?JSON.stringify(data):undefined}),env,ctx);
   return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  function status(result,n,label){assert.equal(result.status,n,label+': '+(result.body.error??'unexpected status'));console.log(label+': PASS');}
  const ownerSession=await request('/api/auth/login',{data:{email:ownerEmail,password:passwd}});
  status(ownerSession,200,'Owner login');
  const invitation=await request('/api/workspace/managers/invitations',{session:ownerSession,data:{email:managerEmail,branch:'Gaborone'}});
  status(invitation,201,'Owner invitation');
  const invite=invitation.body.invitation;
  const token=invite.token??invite.activationToken??new URLSearchParams(new URL(invite.activationUrl).hash.slice(1)).get('token');
  assert.ok(token,'invitation token present');
  const password=randomBytes(24).toString('hex'),data={token,password};
  status(await request('/api/auth/manager-invite/accept',{data}),200,'Invitation activation');
  status(await request('/api/auth/manager-invite/accept',{data}),400,'Activation replay denial');
  const manager=await request('/api/auth/login',{data:{email:managerEmail,password}});
  status(manager,200,'Manager login');
  assert.equal(manager.body.landingPath,'/manager-invite/dashboard/');
  status(await request('/api/auth/login',{data:{email:managerEmail,password,tenantId:foreign}}),403,'Foreign workspace denied');
  status(await request('/api/workspace/managers/locations/grant',{session:ownerSession,data:{managerId:manager.body.user.id,locationId:assigned}}),200,'Assigned branch grant');
  const dashboard=await request('/api/workspace/managers/my-dashboard',{session:manager});
  status(dashboard,200,'Manager dashboard');
  assert.ok(JSON.stringify(dashboard.body).includes(assigned),'assigned location present');
  assert.ok(!JSON.stringify(dashboard.body).includes(other),'foreign location absent');
  status(await request('/api/workspace/managers/locations/revoke',{session:ownerSession,data:{managerId:manager.body.user.id,locationId:assigned}}),200,'Assigned branch revoked');
  const revoked=await request('/api/workspace/managers/my-dashboard',{session:manager});
  assert.ok(!JSON.stringify(revoked.body).includes(assigned),'revoked location hidden');
  console.log('Revoked branch hidden: PASS');
  status(await request('/api/workspace/managers/suspend',{session:ownerSession,data:{managerUserId:manager.body.user.id}}),200,'Manager suspension');
  status(await request('/api/auth/login',{data:{email:managerEmail,password}}),401,'Suspended manager login denied');
  // Rehearse disposal of the entire private fixture database with a transaction.
  sql.exec(`BEGIN IMMEDIATE;
  DELETE FROM auth_rate_limits;
  DELETE FROM audit_events;
  DELETE FROM sessions;
  DELETE FROM workspace_manager_location_grants;
  DELETE FROM workspace_manager_invites;
  DELETE FROM memberships;
  DELETE FROM operating_locations;
  DELETE FROM users;
  DELETE FROM tenants;
  COMMIT;`);
  for (const table of ['auth_rate_limits','audit_events','sessions','workspace_manager_location_grants',
    'workspace_manager_invites','memberships','operating_locations','users','tenants']) {
   assert.equal(sql.prepare(`SELECT count(*) AS n FROM ${table}`).get().n,0,table);
  }
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  console.log('Fixture cleanup and foreign-key integrity: PASS');
});
