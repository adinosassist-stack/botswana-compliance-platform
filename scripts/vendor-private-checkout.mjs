// One synthetic cash checkout through the existing Access-protected HTTP routes.
// Credentials and session cookies stay in memory; errors use fixed vocabulary.
import {randomBytes} from 'node:crypto';
// For the automated, protected fixture only. Never log or persist this value.
export function createVendorPrivateInvitation(){return 'dock-test-'+randomBytes(32).toString('hex')}
const origin='https://dock-staging.thebedesk.com';
const check=(ok,code)=>{if(!ok)throw Error('vendor_private_checkout_'+code)};

export async function runVendorPrivateCheckout({serviceAuth,invitation,tenantId,userId,csrf,deadline,signal,
  fetchImpl=fetch,now=Date.now}={}) {
  check(/^dock-fixture-[a-f0-9]{32}-tenant$/.test(tenantId??'') &&
    userId===tenantId.replace(/-tenant$/,'-user'),'scope');
  check(/^dock-test-[a-f0-9]{64}$/.test(invitation??'') && /^[a-f0-9]{64}$/.test(csrf??'') &&
    typeof serviceAuth?.clientId==='string' && serviceAuth.clientId.length>0 &&
    typeof serviceAuth?.clientSecret==='string' && serviceAuth.clientSecret.length>0,'credentials');
  check(Number.isSafeInteger(deadline) && deadline-now()>0 && deadline-now()<=300000,'deadline');
  check(!signal?.aborted,'aborted');
  const market=tenantId+'-market',stall=tenantId+'-stall';
  const allowed=new Set(['/dock-staging/sign-in','/app/','/api/vendor/locations',
    ...[market,stall].flatMap(id=>['day','events'].map(action=>'/api/vendor/locations/'+id+'/'+action))]);
  let cookie='',requests=0;
  async function request(path,{method='GET',body,headers={}}={}) {
    check(allowed.has(path),'route');
    check(!signal?.aborted,'aborted');
    check(deadline-now()>0 && requests<12,'bounded');
    requests++;
    try {
      const timeout=AbortSignal.timeout(Math.max(1,Math.min(10000,deadline-now())));
      return await fetchImpl(origin+path,{method,body,redirect:'manual',
        signal:signal?AbortSignal.any([timeout,signal]):timeout,headers:{
          'CF-Access-Client-Id':serviceAuth.clientId,'CF-Access-Client-Secret':serviceAuth.clientSecret,
          ...(cookie?{cookie}:{}),...headers}});
    } catch {throw Error('vendor_private_checkout_transport')}
  }
  async function content(response,limit=65536) {
    const reader=response.body?.getReader();check(reader,'body');
    let text='',size=0;const decoder=new TextDecoder();
    try {
      while(true){const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;check(size<=limit,'body_limit');text+=decoder.decode(value,{stream:true});}
      return text+decoder.decode();
    } catch {throw Error('vendor_private_checkout_body')}
    finally {await reader.cancel().catch(()=>{});reader.releaseLock()}
  }
  async function json(path,options,status=200) {
    const response=await request(path,options);
    check(response.status===status && response.headers.get('content-type')?.startsWith('application/json'),'response');
    try{return JSON.parse(await content(response))}catch{throw Error('vendor_private_checkout_json')}
  }
  const admitted=await request('/dock-staging/sign-in',{method:'POST',
    body:new URLSearchParams({ticket:invitation}).toString(),headers:{origin,
      'sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'}});
  check(admitted.status===303 && admitted.headers.get('location')==='/app/','admission');
  const cookies=(admitted.headers.getSetCookie?.()??[admitted.headers.get('set-cookie')]).filter(value=>
    typeof value==='string' && /^__Host-bw_session=[a-f0-9]{64}(?:;|$)/.test(value));
  check(cookies.length===1,'session');cookie=cookies[0].split(';')[0];
  const page=await request('/app/');
  check(page.status===200 && page.headers.get('content-type')?.startsWith('text/html'),'workspace');
  const html=await content(page,2*1024*1024);
  check(html.includes('name="thebe-vendor-dock-rehearsal" content="true"') &&
    html.includes('/js/vendor-retail-bootstrap.mjs') && html.includes('/assets/vendor-retail-panel.css'),'workspace_assets');
  const scope={'x-vendor-tenant':tenantId,'x-vendor-actor':userId};
  const locations=await json('/api/vendor/locations',{headers:scope});
  check(Array.isArray(locations.items) && locations.items.length===2 &&
    [market,stall].every(id=>locations.items.some(item=>item.id===id)),'locations');
  const dayPath=id=>'/api/vendor/locations/'+id+'/day';
  const before=await json(dayPath(market),{headers:scope});
  const sample=before.products?.find(p=>p.sku==='sample');
  check(before.eventCount===0 && before.totals?.salesMinor===0 && before.totals?.cashInMinor===0 &&
    sample?.availableMilli===10000 && sample.carryingCostMinor===2500 && sample.unitPriceMinor===500,'baseline');
  const sale={kind:'sale',requestKey:'automated-cash-'+tenantId.slice(13,-7),
    lines:[{sku:'sample',quantityMilli:2000}],tenders:[{method:'cash',amountMinor:1000}]};
  const options={method:'POST',headers:{...scope,origin,'x-csrf-token':csrf,'content-type':'application/json'},body:JSON.stringify(sale)};
  const eventPath='/api/vendor/locations/'+market+'/events';
  const first=await json(eventPath,options,201);
  check(first.recorded===true && first.replayed===false && typeof first.eventId==='string' &&
    first.snapshot?.kind==='sale' && first.snapshot.currency==='BWP' &&
    first.snapshot.invoiceIssued===false && first.snapshot.financePostingAuthorized===false &&
    first.snapshot.linkedInvoiceId===null && first.snapshot.totals?.revenueMinor===1000 &&
    first.snapshot.totals.cashRecordedMinor===1000,'sale');
  const replay=await json(eventPath,options);
  check(replay.recorded===true && replay.replayed===true && replay.eventId===first.eventId,'idempotency');
  const after=await json(dayPath(market),{headers:scope});
  const remaining=after.products?.find(p=>p.sku==='sample');
  check(after.eventCount===1 && remaining?.availableMilli===8000 && remaining.carryingCostMinor===2000 &&
    after.totals?.salesMinor===1000 && after.totals.cashInMinor===1000 &&
    after.totals.costOfGoodsMinor===500 && after.totals.grossProfitMinor===500 &&
    after.totals.netCashMovementMinor===1000,'readback');
  const other=await json(dayPath(stall),{headers:scope});
  check(other.eventCount===0 && other.products?.find(p=>p.sku==='sample')?.availableMilli===10000 &&
    other.products.find(p=>p.sku==='sample').carryingCostMinor===2500 &&
    other.totals?.salesMinor===0 && other.totals.cashInMinor===0,'location_isolation');
  const denied=await request('/api/vendor/locations',{headers:{...scope,'x-vendor-tenant':tenantId+'-other'}});
  check(denied.status===409,'scope_isolation');
  return {ok:true,mode:'private_http_checkout',checkoutEvents:1,workspaceAssetWiring:true,
    stockVerified:true,cashVerified:true,idempotencyVerified:true,locationIsolationVerified:true,
    scopeIsolationVerified:true,requests,interactiveBrowser:'not_exercised'};
}
