import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {vendorRetailPurgeStatements} from '../cloudflare/src/vendor-retail-purge.js';
import {recordVendorEvent} from '../server/vendor-retail-store.mjs';
const tables=['vendor_retail_lines','vendor_retail_events','vendor_retail_products'];
function d1(sql){return {prepare(query){return {
  all:async()=>({results:sql.prepare(query).all()}),bind(...args){return {run:()=>sql.prepare(query).run(...args)}}
}}}}

test('an installation with no Vendor schema keeps the existing tenant deletion path usable',async()=>{
  const sql=new DatabaseSync(':memory:');
  try{assert.deepEqual(await vendorRetailPurgeStatements(d1(sql),'target'),[])}finally{sql.close()}
});

test('Vendor rows are erased by the coordinator batch in dependency order, preserving another tenant',async()=>{
  const sql=new DatabaseSync(':memory:');
  try{
    sql.exec('PRAGMA foreign_keys=ON');
    for(const table of tables)sql.exec('CREATE TABLE '+table+'(tenant_id TEXT,payload TEXT)');
    for(const table of tables)sql.prepare('INSERT INTO '+table+' VALUES(?,?),(?,?)').run('target','erase','other','retain');
    const statements=await vendorRetailPurgeStatements(d1(sql),'target');
    assert.equal(statements.length,3);
    assert.equal(sql.prepare('SELECT count(*) n FROM vendor_retail_events').get().n,2,'preparation must not delete rows');
    sql.exec('BEGIN');for(const statement of statements)statement.run();sql.exec('COMMIT');
    for(const table of tables)assert.deepEqual(sql.prepare('SELECT tenant_id,payload FROM '+table).all().map(r=>({...r})),[{tenant_id:'other',payload:'retain'}]);
    const worker=readFileSync(new URL('../cloudflare/src/worker.js',import.meta.url),'utf8');
    const start=worker.indexOf('async function finalizeTenantDeletion('),end=worker.indexOf('await env.DB.batch(purgeStatements)',start);
    const coordinator=worker.slice(start,end);
    assert.ok(coordinator.indexOf('await activeLegalHold')<coordinator.indexOf('await vendorRetailPurgeStatements'));
    assert.ok(coordinator.includes('status=\'processing\' AND processing_token=?'));
    assert.ok(coordinator.includes('DELETE FROM tenants WHERE id=?'));
  }finally{sql.close()}
});

test('a partial schema blocks completion and leaves all existing rows untouched',async()=>{
  const sql=new DatabaseSync(':memory:');
  try{sql.exec("CREATE TABLE vendor_retail_products(tenant_id TEXT); INSERT INTO vendor_retail_products VALUES('target')");
    await assert.rejects(vendorRetailPurgeStatements(d1(sql),'target'),/vendor_erasure_schema_unqualified/);
    assert.equal(sql.prepare('SELECT count(*) n FROM vendor_retail_products').get().n,1);
  }finally{sql.close()}
});

test('the exact Vendor schema permits atomic erasure with foreign keys enabled',async()=>{
  const sql=new DatabaseSync(':memory:');
  try{
    sql.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);
      CREATE TABLE operating_locations(tenant_id TEXT,id TEXT,active INTEGER,name TEXT);
      CREATE TABLE finance_customers(tenant_id TEXT,id TEXT,status TEXT);
      CREATE TABLE finance_invoices(tenant_id TEXT,id TEXT,customer_id TEXT,total_minor INTEGER,currency TEXT,status TEXT);
      CREATE TABLE subscriptions(tenant_id TEXT PRIMARY KEY,plan TEXT,status TEXT,trial_ends_at TEXT,current_period_ends_at TEXT);
      INSERT INTO subscriptions VALUES('target','protect','trialing',datetime('now','+14 days'),NULL),('other','protect','active',NULL,datetime('now','+30 days'));
      INSERT INTO memberships VALUES('target','u','owner','active'),('other','u','owner','active');
      INSERT INTO operating_locations VALUES('target','market',1,'Market'),('other','market',1,'Other');`);
    sql.exec(readFileSync(new URL('../db/drafts/vendor-retail-phase0.sql',import.meta.url),'utf8'));
    const db={prepare(query){return {all:async()=>({results:sql.prepare(query).all()}),bind(...args){return {
      first:async()=>sql.prepare(query).get(...args),all:async()=>({results:sql.prepare(query).all(...args)}),run:()=>sql.prepare(query).run(...args)
    }}}},async batch(statements){sql.exec('BEGIN');try{const result=statements.map(statement=>{statement.run();return {success:true}});sql.exec('COMMIT');return result}catch(error){sql.exec('ROLLBACK');throw error}}};
    let id=0;
    for(const tenantId of ['target','other']){
      const scope={tenantId,locationId:'market',actorId:'u',role:'owner'};
      const event=request=>recordVendorEvent({db,scope,request,now:new Date('2026-12-31T08:00:00Z'),newId:()=>String(++id)});
      await event({kind:'product',requestKey:'create-product-00001',sku:'pack',name:'Pack',unit:'pack',unitPriceMinor:500});
      await event({kind:'receive',requestKey:'receive-stock-00001',sku:'pack',quantityMilli:10000,costMinor:2500,method:'cash'});
      await event({kind:'sale',requestKey:'sell-packs-00000001',lines:[{sku:'pack',quantityMilli:2000}],tenders:[{method:'cash',amountMinor:1000}]});
    }
    await db.batch(await vendorRetailPurgeStatements(db,'target'));
    for(const table of tables){
      assert.equal(sql.prepare('SELECT count(*) n FROM '+table+' WHERE tenant_id=?').get('target').n,0);
      assert.ok(sql.prepare('SELECT count(*) n FROM '+table+' WHERE tenant_id=?').get('other').n>0);
    }
    assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{sql.close()}
});

test('invalid tenant scope fails before any database access',async()=>{
  await assert.rejects(vendorRetailPurgeStatements({prepare(){assert.fail('must not read')}},''),/vendor_erasure_scope_invalid/);
});
