// Explicit, unmounted Google Routes adapter. No key, fetch, budget or live
// provider enabled by default. No names, phone numbers, quote or payment data.
const URL='https://routes.googleapis.com/directions/v2:computeRoutes',MAX_BYTES=16384;
const point=p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&p.latitude>=-90&&p.latitude<=90&&p.longitude>=-180&&p.longitude<=180;
const meters=n=>Number.isSafeInteger(n)&&n>=0&&n<=5000000;
async function bounded(response){
 if(!response?.ok||!response.headers?.get('content-type')?.toLowerCase().startsWith('application/json')||
 Number(response.headers.get('content-length')||0)>MAX_BYTES||!response.body?.getReader)return null;
 const reader=response.body.getReader(),d=new TextDecoder('utf-8',{fatal:true});let count=0,raw='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>MAX_BYTES){await reader.cancel();return null;}raw+=d.decode(value,{stream:true})}return JSON.parse(raw+d.decode())}
 catch{return null}finally{reader.releaseLock()}
}
export function createKikiRoadRoute({privatePilotEnabled=false,fetchImpl,reserveLookup,loadCredential,now=Date.now}={}){
 if([fetchImpl,reserveLookup,loadCredential].some(x=>typeof x!=='function'))throw Error('road_route_configuration_required');
 return async ({scope,selectionId,leg,from,to,explicitRouteConsent}={})=>{
  if(privatePilotEnabled!==true||explicitRouteConsent!==true||!scope||!selectionId||!['outbound','return'].includes(leg)||!point(from)||!point(to))return {state:'route_not_authorized'};
  // Host reservation is append-only/capped; no automatic retries on timeout.
  if(await reserveLookup({...scope,selectionId,leg})!==true)return {state:'route_budget_held'};
  const credential=await loadCredential(scope);
  if(!credential||credential.tenantId!==scope.tenantId||credential.enabled!==true||credential.privatePilot!==true||typeof credential.apiKey!=='string'||credential.apiKey.length<12||credential.apiKey.length>200||/\s/.test(credential.apiKey))return {state:'route_unavailable'};
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  try{
   const v=p=>({location:{latLng:{latitude:p.latitude,longitude:p.longitude}}});
   const response=await fetchImpl(URL,{method:'POST',redirect:'error',cache:'no-store',signal:controller.signal,headers:{'content-type':'application/json','X-Goog-Api-Key':credential.apiKey,'X-Goog-FieldMask':'routes.distanceMeters,fallbackInfo'},
     body:JSON.stringify({origin:v(from),destination:v(to),travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE',computeAlternativeRoutes:false})});
   const parsed=await bounded(response),route=parsed?.routes;
   if(parsed?.fallbackInfo||!Array.isArray(route)||route.length!==1||!meters(route[0]?.distanceMeters))return {state:'route_unavailable'};
   return {state:'road_route',provider:'google_routes',distanceMeters:route[0].distanceMeters,measuredAt:now()};
  }catch{return {state:'route_unavailable'}}finally{clearTimeout(timer)}
 };
}
