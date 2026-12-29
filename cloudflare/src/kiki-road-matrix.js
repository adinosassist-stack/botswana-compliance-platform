// Unmounted Google route matrix adapter. Charge budget by matrix elements,
// not calls. Fixed provider endpoint, no credential or real fetch by default.
const URL='https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix',CAP=32768;
const point=p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&p.latitude>=-90&&p.latitude<=90&&p.longitude>=-180&&p.longitude<=180;
const distance=x=>Number.isSafeInteger(x)&&x>=0&&x<=5000000;
async function parse(res){
 if(!res?.ok||!res.headers?.get('content-type')?.toLowerCase().startsWith('application/json')||Number(res.headers.get('content-length')||0)>CAP||!res.body?.getReader)return null;
 const reader=res.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let count=0,s='';
 try{for(;;){let {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>CAP){await reader.cancel();return null}s+=decoder.decode(value,{stream:true})}return JSON.parse(s+decoder.decode())}
 catch{return null}finally{reader.releaseLock()}
}
export function createKikiRoadMatrix({fetchImpl,reserveElements,loadCredential,privatePilotEnabled=false,now=Date.now}={}){
 if([fetchImpl,reserveElements,loadCredential].some(x=>typeof x!=='function'))throw Error('matrix_configuration_required');
 return async ({scope,selectionId,leg,origins,destinations,explicitConsent}={})=>{
  if(privatePilotEnabled!==true||explicitConsent!==true||!scope||!selectionId||!['outbound','return'].includes(leg)||!Array.isArray(origins)||!Array.isArray(destinations)||origins.length<1||destinations.length<1||origins.length*destinations.length>10||!origins.every(point)||!destinations.every(point))return {state:'matrix_not_authorized'};
  const elements=origins.length*destinations.length;
  if(await reserveElements({...scope,selectionId,leg,elements})!==true)return {state:'matrix_budget_held'};
  const key=await loadCredential(scope);
  if(key?.enabled!==true||key.privatePilot!==true||key.tenantId!==scope.tenantId||typeof key.apiKey!=='string'||key.apiKey.length<12||key.apiKey.length>200||/\s/.test(key.apiKey))return {state:'matrix_unavailable'};
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000),waypoint=p=>({waypoint:{location:{latLng:{latitude:p.latitude,longitude:p.longitude}}}});
  try{
   const res=await fetchImpl(URL,{method:'POST',redirect:'error',cache:'no-store',signal:controller.signal,headers:{'content-type':'application/json','X-Goog-Api-Key':key.apiKey,'X-Goog-FieldMask':'originIndex,destinationIndex,status,condition,distanceMeters,fallbackInfo'},
    body:JSON.stringify({origins:origins.map(waypoint),destinations:destinations.map(waypoint),travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE'})});
   const rows=await parse(res);if(!Array.isArray(rows)||rows.length>elements)return {state:'matrix_unavailable'};
   const seen=new Set(),out=[];
   for(const r of rows){
    // Matrix REST serialization may omit default zero indices. A repeated cell
    // is rejected rather than reassigning a result to a different branch.
    const i=r.originIndex??0,j=r.destinationIndex??0;
    if(!Number.isInteger(i)||i<0||i>=origins.length||!Number.isInteger(j)||j<0||j>=destinations.length||seen.has(i+':'+j))return {state:'matrix_unavailable'};
    seen.add(i+':'+j);
    const ok=r.status&&typeof r.status==='object'&&!Array.isArray(r.status)&&(r.status.code===undefined||r.status.code===0)&&r.condition==='ROUTE_EXISTS'&&!r.fallbackInfo&&distance(r.distanceMeters);
    out.push({originIndex:i,destinationIndex:j,state:ok?'road_route':'unavailable',distanceMeters:ok?r.distanceMeters:null});
   }
   return {state:'matrix_review',measuredAt:now(),complete:seen.size===elements,rows:out};
  }catch{return {state:'matrix_unavailable'}}finally{clearTimeout(timer)}
 };
}
