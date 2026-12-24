import {calculateDeliveryTariff} from './kiki-delivery-price.js';
// Owner-selected quote with verified availability snapshots; no inventory
// reservation, staff assignment, dispatch, issue, send or provider by default.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x),ver=x=>Number.isSafeInteger(x)&&x>0;
const distance=x=>Number.isSafeInteger(x)&&x>=0&&x<=5000000;
const point=p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&p.latitude>=-90&&p.latitude<=90&&p.longitude>=-180&&p.longitude<=180;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const safe=(state,data={})=>({state,...data,stockReserved:false,quoteLineAuthorized:false,issueAuthorized:false,sendAuthorized:false});
const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
export function createKikiDeliveryBranchRecommender({verifyOwner,loadComparison,lookupMatrix,now=Date.now,privatePilotEnabled=false}={}){
 if([verifyOwner,loadComparison,lookupMatrix].some(x=>typeof x!=='function'))throw Error('branch_recommendation_configuration_required');
 return async function recommend(p,selectionId){
  if(privatePilotEnabled!==true||p?.role!=='owner'||!id(p.id)||!id(p.tenantId)||!id(selectionId)||await verifyOwner(p)!==true)throw Error('branch_owner_required');
  const scope={tenantId:p.tenantId,ownerId:p.id},read=()=>loadComparison({...scope,selectionId}),e=structuredClone(await read()),at=now();
  const s=e?.selection,d=e?.destination,rows=e?.branches;
  if(s?.tenantId!==scope.tenantId||s.ownerId!==scope.ownerId||s.id!==selectionId||s.ownerSelected!==true||s.explicitRouteConsent!==true||!ver(s.revision)||!ver(s.expiresAt)||s.expiresAt<=at||
    !id(s.quoteSelectionId)||!date(s.requiredBy)||!ver(s.trips)||s.trips>20||!['lowest_customer_fee','shortest_road','earliest_ready'].includes(s.preference)||
    d?.tenantId!==scope.tenantId||d.id!==s.destinationId||d.revision!==s.destinationRevision||d.ownerVerified!==true||d.precision!=='pin_confirmed'||!point(d.point)||!Array.isArray(rows)||rows.length===0||rows.length>5)return safe('needs_details');
  const seen=new Set(),eligible=[],held=[];
  for(const b of rows){
   if(b?.tenantId!==scope.tenantId||!id(b.id)||seen.has(b.id)||!ver(b.revision)||typeof b.name!=='string'||b.name.length>90||!point(b.point))return safe('branch_scope_invalid');
   seen.add(b.id);
   const a=b.availability,t=b.tariff;
   if(b.active!==true||b.ownerVerified!==true||a?.tenantId!==scope.tenantId||a.branchId!==b.id||a.quoteSelectionId!==s.quoteSelectionId||a.ownerVerified!==true||a.canFulfil!==true||
      !ver(a.checkedAt)||a.checkedAt>at||at-a.checkedAt>86400000||!date(a.readyBy)||a.readyBy>s.requiredBy){held.push({branchId:b.id,reason:'fulfilment_not_confirmed'});continue;}
   if(t?.tenantId!==scope.tenantId||t.branchId!==b.id||t.active!==true||t.ownerApproved!==true||!id(t.id)||!ver(t.revision)||t.currency!=='BWP'||!ver(t.effectiveAt)||t.effectiveAt>at||!ver(t.expiresAt)||t.expiresAt<=at){held.push({branchId:b.id,reason:'tariff_not_confirmed'});continue;}
   try{calculateDeliveryTariff(t,0,t.tripMode==='round_trip'?0:null,s.trips);}catch{held.push({branchId:b.id,reason:'tariff_not_confirmed'});continue;}
   eligible.push(b);
  }
  if(!eligible.length)return safe('no_confirmed_branch',{held});
  const outbound=await lookupMatrix({scope,selectionId,leg:'outbound',origins:eligible.map(b=>b.point),destinations:[d.point],explicitConsent:true});
  const backBranches=eligible.filter(b=>b.tariff.tripMode==='round_trip');
  let inbound=null;if(outbound?.state==='matrix_review'&&backBranches.length)inbound=await lookupMatrix({scope,selectionId,leg:'return',origins:[d.point],destinations:backBranches.map(b=>b.point),explicitConsent:true});
  const map=(report,i,j)=>{
   if(report?.state!=='matrix_review'||!ver(report.measuredAt)||report.measuredAt>now()||now()-report.measuredAt>600000||!Array.isArray(report.rows))return null;
   const m=report.rows.filter(x=>x.originIndex===i&&x.destinationIndex===j);
   return m.length===1&&m[0].state==='road_route'&&distance(m[0].distanceMeters)?m[0].distanceMeters:null;
  };
  const result=[];
  for(const [i,b] of eligible.entries()){
   const out=map(outbound,i,0),ret=b.tariff.tripMode==='round_trip'?map(inbound,0,backBranches.indexOf(b)):null;
   if(out===null||b.tariff.tripMode==='round_trip'&&ret===null){held.push({branchId:b.id,reason:'road_route_unavailable'});continue;}
   try{result.push({branchId:b.id,branchName:b.name,branchRevision:b.revision,branchPoint:b.point,tariffId:b.tariff.id,tariffRevision:b.tariff.revision,tariffDigest:await digest(b.tariff),readyBy:b.availability.readyBy,tripMode:b.tariff.tripMode,...calculateDeliveryTariff(b.tariff,out,ret,s.trips)})}catch{held.push({branchId:b.id,reason:'delivery_fee_unavailable'})}
  }
  if(await verifyOwner(p)!==true||await digest(e)!==await digest(await read()))return safe('refresh_required');
  const key=s.preference==='lowest_customer_fee'?'totalMinor':s.preference==='shortest_road'?'totalRoadMetersPerTrip':'readyBy';
  result.sort((a,b)=>key==='readyBy'?a.readyBy.localeCompare(b.readyBy)||a.totalRoadMetersPerTrip-b.totalRoadMetersPerTrip||a.branchId.localeCompare(b.branchId):a[key]-b[key]||a.readyBy.localeCompare(b.readyBy)||a.branchId.localeCompare(b.branchId));
  // A missing route/stock confirmation prevents claiming absolute nearest or
  // cheapest across the network. The owner chooses/approves a branch and tariff.
  const observedAt=now();
  const routeProof={...scope,comparisonId:selectionId,comparisonRevision:s.revision,quoteSelectionId:s.quoteSelectionId,destinationId:d.id,destinationRevision:d.revision,destinationPoint:d.point,trips:s.trips,observedAt,expiresAt:Math.min(s.expiresAt,observedAt+600000,...eligible.map(b=>b.tariff.expiresAt)),ranked:result};
  return safe(result.length?'branch_review_ready':'route_unavailable',{quoteSelectionId:s.quoteSelectionId,ranked:result,recommendedBranchId:result[0]?.branchId??null,held,coverage:held.length||e.completeBranchListConfirmed!==true?'partial':'confirmed_eligible_candidates',preference:s.preference,ownerBranchApprovalRequired:true,routeProof});
 };
}
