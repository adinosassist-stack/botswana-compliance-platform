import {calculatePropertyEstimate} from './property-estimate-calculation.js';
import {validateQuotationCustomPage} from '../../public/js/quotation-customizable-page-model.mjs';

const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const text=(v,max,blank=false)=>{
 if(typeof v!=='string'||v.length>max||(!blank&&!v.trim())||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))throw Error('invalid_estimate');
 return v.trim();
};
export function normalizePropertyEstimate(input){
 try{
  if(!exact(input,['name','scope','exclusions','assumptions','lines','discountMinor','taxRateBasisPoints']))throw Error('fields');
  const {lines,discountMinor,taxRateBasisPoints}=input;
  if(!Array.isArray(lines)||lines.length<1||lines.length>100||
     !Number.isSafeInteger(discountMinor)||discountMinor<0||
     !Number.isSafeInteger(taxRateBasisPoints)||taxRateBasisPoints<0||taxRateBasisPoints>10000)throw Error('values');
  const canonical=Array.from(lines,l=>{
   if(!exact(l,['kind','description','unit','quantityMilli','rateMinor']))throw Error('line');
   return {kind:l.kind,description:text(l.description,240),unit:text(l.unit,20),quantityMilli:l.quantityMilli,rateMinor:l.rateMinor};
  });
  const result=calculatePropertyEstimate(canonical),subtotalMinor=result.subtotalMinor;
  if(discountMinor>subtotalMinor)throw Error('discount');
  const net=BigInt(subtotalMinor-discountMinor),tax=(net*BigInt(taxRateBasisPoints)+5000n)/10000n,total=net+tax;
  if(total>BigInt(Number.MAX_SAFE_INTEGER))throw Error('overflow');
  return {name:text(input.name,120),scope:text(input.scope,4000),exclusions:text(input.exclusions,2000,true),assumptions:text(input.assumptions,2000,true),currency:'BWP',
    lines:result.lines.map((l,i)=>({...l,unit:canonical[i].unit})),subtotalMinor,discountMinor,taxRateBasisPoints,taxMinor:Number(tax),totalMinor:Number(total)};
 }catch{throw Error('invalid_estimate')}
}
// This is an exact commercial-line equivalence check, NOT quotation issuance or acceptance.
// The current canonical quote editor supports only whole-unit quantities and at most 12 lines.
export function assertEstimateQuoteParity(estimate,document){
 let q;try{q=validateQuotationCustomPage(document)}catch{throw Error('estimate_quote_mismatch')}
 if(q.items.length!==estimate.lines.length||q.subtotalCents!==estimate.subtotalMinor||q.discountCents!==estimate.discountMinor||
    q.taxRateBasisPoints!==estimate.taxRateBasisPoints||q.taxCents!==estimate.taxMinor||q.totalCents!==estimate.totalMinor)throw Error('estimate_quote_mismatch');
 for(let i=0;i<q.items.length;i++){
  const a=estimate.lines[i],b=q.items[i];
  if(a.description!==b.description||a.quantityMilli!==b.quantity*1000||a.rateMinor!==b.unitPriceCents||a.amountMinor!==b.totalCents||a.unit!==(b.unit||'unit'))throw Error('estimate_quote_mismatch');
 }
 return true;
}
