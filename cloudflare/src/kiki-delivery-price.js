// Business-owned, versioned transport tariff. No straight-line estimates or
// invented rates; only exact approved road-route evidence or owner measured road km.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const ver=x=>Number.isSafeInteger(x)&&x>0;
const amount=x=>Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000;
const meters=x=>Number.isSafeInteger(x)&&x>=0&&x<=5000000;
const point=p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&p.latitude>=-90&&p.latitude<=90&&p.longitude>=-180&&p.longitude<=180;
const scoped=(x,s)=>x?.tenantId===s.tenantId;
const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const fail=x=>{throw Error(x)};
const no=(state,why)=>({state,reason:why,quoteLineAuthorized:false,issueAuthorized:false,sendAuthorized:false});
const km=m=>(m/1000).toFixed(2);
function tariffOK(t,scope,sel,now){
 return scoped(t,scope)&&t.id===sel.tariffId&&t.revision===sel.tariffRevision&&ver(t.revision)&&t.ownerApproved===true&&t.active===true&&t.branchId===sel.branchId&&t.currency==='BWP'&&ver(t.effectiveAt)&&t.effectiveAt<=now&&ver(t.expiresAt)&&t.expiresAt>now&&
 ['one_way','round_trip'].includes(t.tripMode)&&['ceil_km','proportional_metre'].includes(t.rounding)&&meters(t.includedMeters)&&amount(t.ratePerKmMinor)&&amount(t.baseFeeMinor)&&amount(t.minimumFeeMinor)&&typeof t.waiveWithinIncluded==='boolean';
}
export function calculateDeliveryTariff(t,out,ret,trips){
 if(!t||!['one_way','round_trip'].includes(t.tripMode)||!['ceil_km','proportional_metre'].includes(t.rounding)||!meters(t.includedMeters)||!amount(t.ratePerKmMinor)||!amount(t.baseFeeMinor)||!amount(t.minimumFeeMinor)||typeof t.waiveWithinIncluded!=='boolean'||!meters(out)||((t.tripMode==='round_trip')?!meters(ret):ret!==null)||!ver(trips)||trips>20)fail('delivery_calculation_invalid');
 const travelled=out+(ret??0);
 const billable=Math.max(0,travelled-t.includedMeters);
 const b=t.rounding==='ceil_km'?BigInt(Math.ceil(billable/1000))*BigInt(t.ratePerKmMinor):(BigInt(billable)*BigInt(t.ratePerKmMinor)+999n)/1000n;
 const perTrip=billable===0&&t.waiveWithinIncluded?0n:[b+BigInt(t.baseFeeMinor),BigInt(t.minimumFeeMinor)].reduce((a,c)=>a>c?a:c);
 const total=Number(perTrip*BigInt(trips));
 if(!amount(total))fail('delivery_fee_out_of_range');
 return {outboundMeters:out,returnMeters:ret,totalRoadMetersPerTrip:travelled,includedMeters:t.includedMeters,billableMetersPerTrip:billable,trips,ratePerKmMinor:t.ratePerKmMinor,feePerTripMinor:Number(perTrip),totalMinor:total};
}
export function createKikiDeliveryPricing({verifyOwner,loadSelection,lookupRoadRoute,loadProof,loadApproval,loadBranchReview=async()=>null,now=Date.now,privatePilotEnabled=false}={}){
 if([verifyOwner,loadSelection,lookupRoadRoute,loadProof,loadApproval,loadBranchReview].some(x=>typeof x!=='function'))fail('delivery_configuration_required');
 async function owner(p){if(privatePilotEnabled!==true||p?.role!=='owner'||!id(p.id)||!id(p.tenantId)||await verifyOwner(p)!==true)fail('delivery_owner_required');return {tenantId:p.tenantId,ownerId:p.id}}
 async function selected(p,selectionId){
  const s=await owner(p);if(!id(selectionId))fail('delivery_selection_required');
  const e=structuredClone(await loadSelection({...s,selectionId})),r=e?.selection,branch=e?.branch,dest=e?.destination,t=e?.tariff,at=now();
  if(!scoped(r,s)||r.ownerId!==s.ownerId||r.id!==selectionId||r.ownerSelected!==true||r.ownerConfirmedSeparateDeliveryCharge!==true||!ver(r.revision)||!ver(r.expiresAt)||r.expiresAt<=at||
     !id(r.branchId)||!ver(r.branchRevision)||!id(r.destinationId)||!ver(r.destinationRevision)||!id(r.tariffId)||!ver(r.tariffRevision)||!id(r.quoteSelectionId)||!ver(r.trips)||r.trips>20)return null;
  if(!scoped(branch,s)||branch.id!==r.branchId||branch.revision!==r.branchRevision||branch.active!==true||branch.ownerVerified!==true||!point(branch.point)||
     !scoped(dest,s)||dest.id!==r.destinationId||dest.revision!==r.destinationRevision||dest.ownerVerified!==true||dest.precision!=='pin_confirmed'||!point(dest.point)||!tariffOK(t,s,r,at))return null;
  const binding={...s,selectionId,selectionRevision:r.revision,expiresAt:r.expiresAt,quoteSelectionId:r.quoteSelectionId,branch:{id:branch.id,revision:branch.revision,point:branch.point},destination:{id:dest.id,revision:dest.revision,point:dest.point},tariff:t,trips:r.trips,distanceSource:r.distanceSource,branchMatrixReviewId:r.branchMatrixReviewId??null,ownerRoadDistanceConfirmed:r.ownerRoadDistanceConfirmed===true,outboundRoadMeters:r.outboundRoadMeters??null,returnRoadMeters:r.returnRoadMeters??null,explicitRouteConsent:r.explicitRouteConsent===true};
  return {binding,selection:r,key:await digest(binding)};
 }
 async function current(p,selectionId){return selected(p,selectionId)}
 async function matrixDistance(first){
  const {binding:b,selection:r}=first;if(!id(r.branchMatrixReviewId))return null;
  const proof=structuredClone(await loadBranchReview({tenantId:b.tenantId,ownerId:b.ownerId,reviewId:r.branchMatrixReviewId})),t=now();
  if(!proof||proof.tenantId!==b.tenantId||proof.ownerId!==b.ownerId||proof.comparisonId!==r.branchMatrixReviewId||proof.quoteSelectionId!==b.quoteSelectionId||proof.destinationId!==b.destination.id||proof.destinationRevision!==b.destination.revision||JSON.stringify(proof.destinationPoint)!==JSON.stringify(b.destination.point)||proof.trips!==b.trips||!ver(proof.observedAt)||proof.observedAt>t||t-proof.observedAt>600000||!ver(proof.expiresAt)||proof.expiresAt<=t||!Array.isArray(proof.ranked))return null;
  const currentTariffDigest=await digest(b.tariff);
  const m=proof.ranked.filter(x=>JSON.stringify(x.branchPoint)===JSON.stringify(b.branch.point)&&x.tariffDigest===currentTariffDigest&&x.branchId===b.branch.id&&x.branchRevision===b.branch.revision&&x.tariffId===b.tariff.id&&x.tariffRevision===b.tariff.revision&&x.tripMode===b.tariff.tripMode);
  if(m.length!==1||!meters(m[0].outboundMeters)||b.tariff.tripMode==='round_trip'&&!meters(m[0].returnMeters)||b.tariff.tripMode==='one_way'&&m[0].returnMeters!==null)return null;
  return {out:m[0].outboundMeters,ret:m[0].returnMeters,proofDigest:await digest(proof),expiresAt:proof.expiresAt};
 }
 function distanceProof(r,at){return r?.state==='road_route'&&r.provider==='google_routes'&&meters(r.distanceMeters)&&ver(r.measuredAt)&&r.measuredAt<=at&&at-r.measuredAt<=600000;}
 return {
 async prepare(p,selectionId){
  const first=await current(p,selectionId);if(!first)return no('needs_details','Confirm branch, exact delivery pin, trip count and approved tariff.');
  const {binding:b,selection:r}=first;let out,ret=null,source,matrixProofDigest=null,matrixExpiry=Infinity;
  if(r.distanceSource==='owner_measured_road'){
   if(r.ownerRoadDistanceConfirmed!==true||!meters(r.outboundRoadMeters)||b.tariff.tripMode==='round_trip'&&!meters(r.returnRoadMeters))return no('needs_distance','Confirm actual road distance for each charged leg.');
   out=r.outboundRoadMeters;if(b.tariff.tripMode==='round_trip')ret=r.returnRoadMeters;source='owner_confirmed_road_distance';
  }else if(r.distanceSource==='branch_matrix'){
   const m=await matrixDistance(first);if(!m)return no('needs_distance','Fresh exact branch-comparison route required.');out=m.out;ret=m.ret;matrixProofDigest=m.proofDigest;matrixExpiry=m.expiresAt;source='verified_branch_matrix';
  }else{
   if(r.distanceSource!=='routing_provider'||b.explicitRouteConsent!==true)return no('needs_distance','Approve route lookup or provide measured road distance.');
   const lookup=(leg,from,to)=>lookupRoadRoute({scope:{tenantId:b.tenantId,ownerId:b.ownerId},selectionId,leg,from,to,explicitRouteConsent:true});
   const outbound=await lookup('outbound',b.branch.point,b.destination.point);
   if(!distanceProof(outbound,now()))return no('needs_distance','No verified road route returned. Confirm a valid location or road distance.');
   out=outbound.distanceMeters;
   if(b.tariff.tripMode==='round_trip'){
    const back=await lookup('return',b.destination.point,b.branch.point);
    if(!distanceProof(back,now()))return no('needs_distance','Return route unavailable. Do not assume the same distance.');
    ret=back.distanceMeters;
   }
   source='road_route_provider';
  }
  const fresh=await current(p,selectionId);if(!fresh||fresh.key!==first.key)return no('refresh_required','Branch, location or tariff changed.');
  const breakdown=calculateDeliveryTariff(b.tariff,out,ret,b.trips),reviewedAt=now();
  const proof={tenantId:b.tenantId,ownerId:b.ownerId,selectionId,selectionKey:first.key,quoteSelectionId:b.quoteSelectionId,tariffId:b.tariff.id,tariffRevision:b.tariff.revision,source,matrixProofDigest,reviewedAt,expiresAt:Math.min(b.expiresAt,b.tariff.expiresAt,reviewedAt+600000,matrixExpiry),breakdown};
  return {state:'fee_review_ready',reviewDigest:await digest(proof),proof,preview:{...breakdown,tripMode:b.tariff.tripMode,currency:'BWP',taxTreatment:'net fee; existing quotation tax setting applies'},quoteLineAuthorized:false,issueAuthorized:false,sendAuthorized:false};
 },
 async confirmQuoteLine(p,selectionId,approvalId){
  const s=await owner(p),selected=await current(p,selectionId);
  if(!selected||!id(approvalId))return no('held','Current delivery pricing selection required.');
  const approval=structuredClone(await loadApproval({...s,selectionId,approvalId})),proof=structuredClone(await loadProof({...s,selectionId}));
  if(!scoped(approval,s)||approval.ownerId!==s.ownerId||approval.selectionId!==selectionId||approval.id!==approvalId||approval.origin!=='owner_ui'||approval.status!=='approved'||!ver(approval.expiresAt)||approval.expiresAt<=now()||
     !scoped(proof,s)||proof.ownerId!==s.ownerId||proof.selectionId!==selectionId||proof.selectionKey!==selected.key||!ver(proof.expiresAt)||proof.expiresAt<=now()||proof.quoteSelectionId!==selected.binding.quoteSelectionId||
     await digest(proof)!==approval.reviewDigest)return no('refresh_required','Delivery quote or approval changed.');
  const {outboundMeters,returnMeters}=proof.breakdown??{};
  if(proof.source==='verified_branch_matrix'){const m=await matrixDistance(selected);if(!m||m.proofDigest!==proof.matrixProofDigest||m.out!==outboundMeters||m.ret!==returnMeters)return no('refresh_required','Branch-comparison route changed.');}
  if(!meters(outboundMeters)||selected.binding.tariff.tripMode==='round_trip'&&!meters(returnMeters)||selected.binding.tariff.tripMode==='one_way'&&returnMeters!==null)return no('held','Invalid road distance evidence.');
  const currentPrice=calculateDeliveryTariff(selected.binding.tariff,outboundMeters,returnMeters,selected.binding.trips);
  if(JSON.stringify(currentPrice)!==JSON.stringify(proof.breakdown))return no('refresh_required','Delivery price changed.');
  const fresh=await current(p,selectionId);
  if(!fresh||fresh.key!==selected.key||JSON.stringify(approval)!==JSON.stringify(await loadApproval({...s,selectionId,approvalId})))return no('refresh_required','Approval or tariff changed.');
  // Existing owner price-selection interface. Host attaches this to the exact
  // quote selection only after verifying owner approval, and rechecks before save.
  return {state:'quote_line_ready',quoteSelectionId:proof.quoteSelectionId,deliverySelectionId:selectionId,line:{source:'owner_confirmed',deliverySelectionId:selectionId,description:'Delivery ('+km(currentPrice.totalRoadMetersPerTrip)+' km per trip, '+currentPrice.trips+' trip'+(currentPrice.trips===1?'':'s')+')',quantity:1,quantityConfirmed:true,unitPriceMinor:currentPrice.totalMinor,ownerPriceConfirmed:true,ownerPriceApprovalId:approvalId,included:currentPrice.totalMinor===0},quoteLineAuthorized:true,issueAuthorized:false,sendAuthorized:false};
 }
 };
}


// A host can use this pure edit proposal to add/replace precisely one delivery
// line in the exact reviewed quote selection. No source record is persisted.
export function proposeDeliveryLineEdit(quoteSelection,charge){
 if(charge?.state!=='quote_line_ready'||charge.quoteLineAuthorized!==true||!id(charge.deliverySelectionId)||
    quoteSelection?.id!==charge.quoteSelectionId||quoteSelection.ownerSelected!==true||!Array.isArray(quoteSelection.lines)||
    charge.line?.deliverySelectionId!==charge.deliverySelectionId||charge.line?.ownerPriceConfirmed!==true) return no('held','Confirm exact quotation and approved delivery charge.');
 const existing=quoteSelection.lines.filter(x=>x?.deliverySelectionId===charge.deliverySelectionId);
 if(existing.length>1)return no('held','Duplicate delivery line requires owner review.');
 const other=quoteSelection.lines.filter(x=>x?.deliverySelectionId!==charge.deliverySelectionId);
 if(other.length>=12)return no('held','Quotation has no room for another line.');
 return {state:'selection_edit_proposed',selection:{...quoteSelection,lines:[...other,structuredClone(charge.line)]},persisted:false,issueAuthorized:false,sendAuthorized:false};
}
