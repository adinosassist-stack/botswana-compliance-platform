// Source-only private readiness checker. Never decides loan eligibility,
// tax compliance, procurement qualification, or submits/contacts anybody.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const text=(x,n)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=n&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(x);
const version=x=>Number.isSafeInteger(x)&&x>0;
const scoped=(x,s)=>x?.tenantId===s.tenantId&&x.ownerId===s.ownerId;
const safe=(state,data={})=>({state,...data,applicationAuthorized:false,submissionAuthorized:false,creditDecision:false,complianceCertified:false});
const day=86400000;
export const CEDA_SERVICES_STARTER=Object.freeze({
 documentNo:'HS/FRM/24',revision:'06',effectiveDate:'2026-04-01',
 source:'https://www.ceda.co.bw/application-centre',
 sourceDocument:'https://www.ceda.co.bw/file/16540/download?token=fTGfg9Jk',
 // Selected thematic starter requirements; never described as complete or as a
 // universal CEDA list. CEDA asks applicants to confirm project-specific needs.
 rows:Object.freeze([
  {id:'identity',label:'Certified applicant identity evidence',kind:'identity_certification',sourceRows:'1,25',minCount:1},
  {id:'registration',label:'Business registration / company authority documents',kind:'registration',sourceRows:'2–4',minCount:1,conditional:true},
  {id:'statements',label:'Bank statements for the relevant account(s)',kind:'bank_statement_pack',sourceRows:'5–6',minCount:1,conditional:true,coverageMonths:12},
  {id:'existing_debt',label:'Existing borrowing statements',kind:'debt_statement_pack',sourceRows:'7',minCount:1,conditional:true},
  {id:'audited',label:'Applicable audited accounts',kind:'audited_financial_pack',sourceRows:'8',minCount:1,conditional:true},
  {id:'licence',label:'Relevant operating licence',kind:'licence',sourceRows:'16',minCount:1,conditional:true,validity:'deadline'},
  {id:'lease',label:'Premises lease or rental evidence',kind:'lease',sourceRows:'17',minCount:1,conditional:true},
  {id:'plan',label:'Completed application and business plan',kind:'business_plan_application_pack',sourceRows:'28',minCount:1},
  {id:'projections',label:'Five-year financial projections and assumptions',kind:'financial_projection_pack',sourceRows:'20',minCount:1},
  {id:'asset_quotes',label:'Three distinct supplier quotes for financed items',kind:'supplier_quote',sourceRows:'22',minCount:3,distinctIssuer:true,conditional:true},
  {id:'insurance_quotes',label:'Applicable insurance quotations',kind:'insurance_quote',sourceRows:'23',minCount:3,distinctIssuer:true,conditional:true},
  {id:'tax',label:'Current tax clearance evidence, if applicable',kind:'tax_clearance',sourceRows:'30',minCount:1,conditional:true,validity:'deadline'},
  {id:'clients',label:'Evidence of prospective client demand',kind:'client_interest',sourceRows:'35',minCount:3,distinctIssuer:true,conditional:true},
  {id:'kyc',label:'KYC documents and address evidence',kind:'kyc_pack',sourceRows:'38',minCount:1}
 ].map(Object.freeze))
});
function validRequirement(r){return id(r?.id)&&text(r.label,160)&&id(r.kind)&&text(r.sourceRows,100)&&version(r.minCount)&&r.minCount<=10&&
 (r.coverageMonths===undefined||version(r.coverageMonths)&&r.coverageMonths<=60)&&[undefined,'deadline'].includes(r.validity);}
function monthsBefore(d,count){
 const dt=new Date(d+'T00:00:00Z'),year=dt.getUTCFullYear(),month=dt.getUTCMonth(),dayOfMonth=dt.getUTCDate();
 const target=new Date(Date.UTC(year,month-count,1)),last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
 target.setUTCDate(Math.min(dayOfMonth,last));return target.toISOString().slice(0,10);
}
function checkRows(rows,pack,evidence,scope,deadline,asOf){
 const counts={verified:0,missing:0,needs_review:0,expired:0,not_applicable:0};
 const results=[],seen=new Set();
 for(const r of rows){
  if(!validRequirement(r)||seen.has(r.id))throw Error('readiness_invalid_checklist');seen.add(r.id);
  const a=pack.applicability?.[r.id];
  if(r.conditional===true&&a?.ownerConfirmed!==true){counts.needs_review++;results.push({id:r.id,label:r.label,status:'needs_review',reason:'Confirm whether this requirement applies.'});continue;}
  if(r.conditional===true&&a.applies===false){if(!text(a.reason,240)){counts.needs_review++;results.push({id:r.id,label:r.label,status:'needs_review',reason:'Record why this requirement does not apply.'});continue;}counts.not_applicable++;results.push({id:r.id,label:r.label,status:'not_applicable',reason:a.reason});continue;}
  if(r.conditional===true&&a.applies!==true){counts.needs_review++;results.push({id:r.id,label:r.label,status:'needs_review',reason:'Applicability has not been confirmed.'});continue;}
  const docs=evidence.filter(e=>scoped(e,scope)&&e.requirementId===r.id&&e.kind===r.kind&&e.packId===pack.id&&id(e.documentId)&&version(e.revision));
  let expired=0,review=0;const unique=new Set(),issuers=new Set(),verified=[];
  for(const e of docs){
    if(unique.has(e.documentId)){review++;continue;}unique.add(e.documentId);
    if(e.ownerReviewed!==true||e.verifiedCurrent!==true||!date(e.reviewedOn)||e.reviewedOn>asOf){review++;continue;}
    if(r.validity==='deadline'&&(!date(e.validThrough)||e.validThrough<deadline)){expired++;continue;}
    if(r.coverageMonths!==undefined&&(!date(e.coverageFrom)||!date(e.coverageThrough)||e.coverageThrough>asOf||Date.parse(asOf)-Date.parse(e.coverageThrough)>31*day||Date.parse(e.coverageFrom)>Date.parse(monthsBefore(e.coverageThrough,r.coverageMonths))+day)){review++;continue;}
    if(r.distinctIssuer===true){if(!id(e.issuerId)||issuers.has(e.issuerId)){review++;continue;}issuers.add(e.issuerId);}
    verified.push({documentId:e.documentId,revision:e.revision});
  }
  const status=verified.length>=r.minCount?'verified':expired?'expired':review?'needs_review':'missing';
  counts[status]++;results.push({id:r.id,label:r.label,status,sourceRows:r.sourceRows,requiredCount:r.minCount,verifiedCount:verified.length,evidence:verified});
 }
 return {counts,requirements:results,allListedEvidenceVerified:counts.missing+counts.needs_review+counts.expired===0};
}
export function createKikiReadiness({verifyOwner,loadPack,loadEvidence,businessClock,now=Date.now,privatePilotEnabled=false}={}){
 if([verifyOwner,loadPack,loadEvidence,businessClock].some(x=>typeof x!=='function'))throw Error('readiness_configuration_required');
 return async function readiness(p,packId){
  if(privatePilotEnabled!==true||p?.role!=='owner'||!id(p.id)||!id(p.tenantId)||!id(packId)||await verifyOwner(p)!==true)throw Error('readiness_owner_required');
  const scope={tenantId:p.tenantId,ownerId:p.id},pack=structuredClone(await loadPack({...scope,packId})),t=now(),asOf=businessClock(new Date(t)).date;
  if(!scoped(pack,scope)||pack.id!==packId||pack.ownerSelected!==true||!version(pack.revision)||!date(asOf)||!Number.isSafeInteger(pack.sourceCheckedAt)||pack.sourceCheckedAt>t||t-pack.sourceCheckedAt>30*day||
    pack.sourceVerified!==true||!date(pack.deadline)||pack.deadline<asOf)return safe('source_or_deadline_review',{message:'Confirm the current checklist or notice, and its deadline.'});
  let rows,source,coverage;
  if(pack.kind==='ceda_services'){
    if(pack.sourceDocumentNo!==CEDA_SERVICES_STARTER.documentNo||pack.sourceRevision!==CEDA_SERVICES_STARTER.revision||pack.sourceEffectiveDate!==CEDA_SERVICES_STARTER.effectiveDate)return safe('source_or_deadline_review');
    rows=CEDA_SERVICES_STARTER.rows;source=CEDA_SERVICES_STARTER.source;coverage='starter_subset_confirm_full_project_checklist';
  }else if(pack.kind==='tender'){
    if(!id(pack.noticeId)||!version(pack.noticeRevision)||!text(pack.sourceReference,240)||pack.requirementsOwnerVerified!==true||!Array.isArray(pack.requirements)||pack.requirements.length===0||pack.requirements.length>60)return safe('notice_review_required');
    // Server-owned extraction from the actual selected tender, not a universal PPRA or tax rule.
    rows=pack.requirements;source=pack.sourceReference;coverage='selected_notice_only';
  }else return safe('unsupported_checklist');
  const evidence=structuredClone(await loadEvidence({...scope,packId,revision:pack.revision}));
  if(!Array.isArray(evidence)||evidence.length>250)return safe('evidence_unavailable');
  const r=checkRows(rows,pack,evidence,scope,pack.deadline,asOf);
  if(await verifyOwner(p)!==true||JSON.stringify(pack)!==JSON.stringify(await loadPack({...scope,packId})))return safe('refresh_required');
  // Metadata only. Never read or export sensitive document bodies; no automatic submission.
  return safe('readiness_review',{...r,asOf,deadline:pack.deadline,source,coverage,completeApplicationVerified:false,
    message:r.allListedEvidenceVerified?'Listed evidence reviewed. Confirm the full current requirements with the institution.':'Resolve missing, expired or unreviewed evidence before proceeding.'});
 };
}
