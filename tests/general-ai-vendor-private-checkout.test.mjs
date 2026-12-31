import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {runVendorPrivateCheckout} from '../scripts/vendor-private-checkout.mjs';
import {handleVendorRetailRequest} from '../cloudflare/src/vendor-retail-http.js';

const tenantId='dock-fixture-'+'a'.repeat(32)+'-tenant',userId=tenantId.replace(/-tenant$/,'-user');
const origin='https://dock-staging.thebedesk.com';
test('automated Vendor invitation is generated privately without a saved secret',async()=>{
  const helper=await import('../scripts/vendor-private-checkout.mjs');
  assert.equal(typeof helper.createVendorPrivateInvitation,'function');
  const first=helper.createVendorPrivateInvitation(),second=helper.createVendorPrivateInvitation();
  assert.match(first,/^dock-test-[a-f0-9]{64}$/);
  assert.match(second,/^dock-test-[a-f0-9]{64}$/);
  assert.notEqual(first,second);
  const runner=readFileSync(new URL('../scripts/execute-dock-staging-research.mjs',import.meta.url),'utf8');
  assert.ok(runner.includes('const vendorInvitation=createVendorPrivateInvitation()'));
  assert.ok(runner.includes('update(vendorInvitation)'));
  assert.ok(runner.includes('invitation:vendorInvitation,tenantId:fixture.tenantId'));
  assert.ok(!runner.includes('env.DOCK_VENDOR_INVITATION'));
  assert.ok(runner.includes("env.GITHUB_RUN_ATTEMPT !== '1'"));
  assert.ok(runner.includes("env.GITHUB_TRIGGERING_ACTOR !== 'adinosassist-stack'"));
  assert.ok(runner.includes('await verifyVoiceServiceAccess({serviceAuth})'));
});
function fixture(overrides={}) {
  const sql=new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);
    CREATE TABLE operating_locations(tenant_id TEXT,id TEXT,active INTEGER,name TEXT);
    CREATE TABLE finance_customers(tenant_id TEXT,id TEXT,status TEXT);
    CREATE TABLE finance_invoices(tenant_id TEXT,id TEXT,customer_id TEXT,total_minor INTEGER,currency TEXT,status TEXT);`);
  sql.exec(readFileSync(new URL('../db/drafts/vendor-retail-phase0.sql',import.meta.url),'utf8'));
  sql.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(tenantId,userId);
  for(const location of ['market','stall']){
    sql.prepare('INSERT INTO operating_locations VALUES(?,?,1,?)').run(tenantId,tenantId+'-'+location,location);
    sql.prepare("INSERT INTO vendor_retail_products(tenant_id,location_id,sku,name,unit,unit_price_minor,available_milli,carrying_cost_minor) VALUES(?,?,'sample','Sample pack','pack',500,10000,2500)").run(tenantId,tenantId+'-'+location);
  }
  const db={prepare(statement){return {bind(...args){return {
    first:async()=>sql.prepare(statement).get(...args),all:async()=>({results:sql.prepare(statement).all(...args)}),
    run:()=>sql.prepare(statement).run(...args)}}}},async batch(statements){
      sql.exec('BEGIN');try{const results=statements.map(s=>{s.run();return {success:true}});sql.exec('COMMIT');return results}
      catch(e){sql.exec('ROLLBACK');throw e}
    }};
  const seen=[];let now=1800000000000;
  const options={tenantId,userId,invitation:'dock-test-'+'b'.repeat(64),csrf:'c'.repeat(64),
    serviceAuth:{clientId:'synthetic-client',clientSecret:'synthetic-secret'},deadline:now+240000,now:()=>now,
    fetchImpl:async(url,opts)=>{
      const parsed=new URL(url);assert.equal(parsed.origin,origin);assert.equal(opts.redirect,'manual');
      seen.push({path:parsed.pathname,method:opts.method});
      assert.equal(opts.headers['CF-Access-Client-Secret'],'synthetic-secret');
      const intercepted=await overrides.intercept?.(parsed.pathname,opts,{sql,expire:()=>{now=options.deadline}});
      if(intercepted)return intercepted;
      if(parsed.pathname==='/dock-staging/sign-in'){
        assert.equal(new URLSearchParams(opts.body).get('ticket'),options.invitation);
        assert.equal(opts.headers.origin,origin);assert.equal(opts.headers['sec-fetch-site'],'same-origin');
        return new Response(null,{status:303,headers:{location:'/app/','set-cookie':'__Host-bw_session='+'d'.repeat(64)+'; Secure; HttpOnly'}});
      }
      assert.equal(opts.headers.cookie,'__Host-bw_session='+'d'.repeat(64));
      if(parsed.pathname==='/app/')return new Response('<meta name="thebe-vendor-dock-rehearsal" content="true"><link href="/assets/vendor-retail-panel.css"><script src="/js/vendor-retail-bootstrap.mjs"></script>',{headers:{'content-type':'text/html'}});
      return handleVendorRetailRequest({request:new Request(url,{method:opts.method,headers:opts.headers,...(opts.body?{body:opts.body}:{})}),
        env:{DB:db,THEBE_VENDOR_MODE_ENABLED:'true'},auth:{tenant_id:tenantId,user_id:userId,role:'owner'},
        readJson:r=>r.json(),mutationAllowed:r=>r.headers.get('origin')===origin&&r.headers.get('x-csrf-token')===options.csrf});
    }};
  return {options,seen,sql,close:()=>sql.close()};
}

test('one private checkout persists exact stock, cash, cost, duplicate key and isolated location state',async()=>{
  const f=fixture();try{
    const result=await runVendorPrivateCheckout(f.options);
    assert.equal(result.ok,true);assert.equal(result.checkoutEvents,1);assert.equal(result.requests,9);
    assert.equal(result.interactiveBrowser,'not_exercised');
    assert.equal(f.sql.prepare('SELECT count(*) n FROM vendor_retail_events').get().n,1);
    assert.deepEqual(f.sql.prepare('SELECT available_milli,carrying_cost_minor FROM vendor_retail_products WHERE location_id=?').get(tenantId+'-market'),
      Object.assign(Object.create(null),{available_milli:8000,carrying_cost_minor:2000}));
    assert.ok(!JSON.stringify(result).includes('synthetic-secret'));
  }finally{f.close()}
});

test('rejects non-synthetic identities, malformed credentials and expired windows before any request',async()=>{
  const f=fixture();try{for(const change of [{tenantId:'real-tenant'},{userId:'other-user'},
    {invitation:'missing'},{csrf:'missing'},{deadline:f.options.now()-1},{deadline:f.options.now()+600000}]){
    await assert.rejects(runVendorPrivateCheckout({...f.options,...change}),/^Error: vendor_private_checkout_/);
    assert.equal(f.seen.length,0);
  }}finally{f.close()}
});

test('does not follow an admission redirect or disclose upstream credential-bearing errors',async()=>{
  const f=fixture({intercept:async path=>path==='/dock-staging/sign-in'?new Response(null,{status:302,headers:{location:'https://elsewhere.invalid'}}):null});
  try{await assert.rejects(runVendorPrivateCheckout(f.options),{message:'vendor_private_checkout_admission'});assert.equal(f.seen.length,1)}finally{f.close()}
  await assert.rejects(runVendorPrivateCheckout({...fixtureOptions(),fetchImpl:async()=>{throw Error('synthetic-secret')}}),{message:'vendor_private_checkout_transport'});
});
function fixtureOptions(){return {tenantId,userId,invitation:'dock-test-'+'b'.repeat(64),csrf:'c'.repeat(64),
  serviceAuth:{clientId:'synthetic-client',clientSecret:'synthetic-secret'},deadline:Date.now()+240000};}

test('missing Vendor workspace assets prevents checkout',async()=>{
  const f=fixture({intercept:async path=>path==='/app/'?new Response('<h1>Workspace</h1>',{headers:{'content-type':'text/html'}}):null});
  try{await assert.rejects(runVendorPrivateCheckout(f.options),{message:'vendor_private_checkout_workspace_assets'});
    assert.equal(f.sql.prepare('SELECT count(*) n FROM vendor_retail_events').get().n,0)}finally{f.close()}
});

test('unexpected initial stock prevents mutations and expiry between reads prevents checkout',async()=>{
  const f=fixture();try{f.sql.exec('UPDATE vendor_retail_products SET available_milli=9000');
    await assert.rejects(runVendorPrivateCheckout(f.options),{message:'vendor_private_checkout_baseline'});
    assert.equal(f.sql.prepare('SELECT count(*) n FROM vendor_retail_events').get().n,0)}finally{f.close()}
  const expired=fixture({intercept:async(path,opts,{expire})=>{if(path.endsWith('/day'))expire()}});
  try{await assert.rejects(runVendorPrivateCheckout(expired.options),{message:'vendor_private_checkout_bounded'});
    assert.equal(expired.sql.prepare('SELECT count(*) n FROM vendor_retail_events').get().n,0)}finally{expired.close()}
});

test('a persisted sale with incorrect day totals cannot produce a pass result',async()=>{
  let dayReads=0;
  const f=fixture({intercept:async path=>path.endsWith('-market/day')&&++dayReads===2?
    new Response(JSON.stringify({eventCount:1,products:[{sku:'sample',availableMilli:8000,carryingCostMinor:2000}],totals:{salesMinor:0}}),{headers:{'content-type':'application/json'}}):null});
  try{await assert.rejects(runVendorPrivateCheckout(f.options),{message:'vendor_private_checkout_readback'});
    assert.equal(f.sql.prepare('SELECT count(*) n FROM vendor_retail_events').get().n,1)}finally{f.close()}
});

test('oversized or malformed upstream content fails with a fixed non-secret diagnostic',async()=>{
  for(const body of ['x'.repeat(65537),'not-json synthetic-secret']){
    const f=fixture({intercept:async path=>path==='/api/vendor/locations'?new Response(body,{headers:{'content-type':'application/json'}}):null});
    try{await assert.rejects(runVendorPrivateCheckout(f.options),{message:'vendor_private_checkout_json'})}finally{f.close()}
  }
});

test('operator cancellation stops automation before requests or before a later checkout mutation',async()=>{
  const abort=new AbortController();abort.abort(Error('synthetic-secret'));
  await assert.rejects(runVendorPrivateCheckout({...fixtureOptions(),signal:abort.signal,
    fetchImpl:async()=>assert.fail('must not request')}),{message:'vendor_private_checkout_aborted'});
  const during=new AbortController();
  const f=fixture({intercept:async path=>{if(path.endsWith('/day'))during.abort()}});
  try{await assert.rejects(runVendorPrivateCheckout({...f.options,signal:during.signal}),{message:'vendor_private_checkout_aborted'});
    assert.equal(f.sql.prepare('SELECT count(*) n FROM vendor_retail_events').get().n,0)}finally{f.close()}
});

test('workspace HTML can exceed JSON bounds while remaining explicitly bounded',async()=>{
  const f=fixture({intercept:async path=>path==='/app/'?new Response(' '.repeat(70000)+
    '<meta name="thebe-vendor-dock-rehearsal" content="true"><link href="/assets/vendor-retail-panel.css"><script src="/js/vendor-retail-bootstrap.mjs"></script>',
    {headers:{'content-type':'text/html'}}):null});
  try{assert.equal((await runVendorPrivateCheckout(f.options)).ok,true)}finally{f.close()}
});
