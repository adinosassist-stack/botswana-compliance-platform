import {previewPayeRemittance} from "./regulatory-paye-remittance-preview.js";
import {isPayeRemittanceRule,paye2026PromotionGuard} from "./regulatory-paye-2026-deadline-guard.js";
import {validatePayePaymentMonth} from "./regulatory-paye-confirmation-contract.js";

// Pure planning stage. Only persisted tenant-scoped records may be supplied by
// the scheduler. Never writes obligations or grants publication authority.
export function planConfirmedPayeOccurrences(rule, confirmations, {currentMonth}={}) {
  const guard=paye2026PromotionGuard(rule);
  if(!isPayeRemittanceRule(rule)||!guard.ok||guard.historicalOnly||rule.status!=="published")
    return {occurrences:[],review:[{reason:"published_current_paye_rule_required"}]};
  if(!validatePayePaymentMonth(currentMonth))return {occurrences:[],review:[{reason:"current_month_required"}]};
  const occurrences=[],review=[],seen=new Set();
  for(const record of confirmations||[]){
    const month=record?.payment_month;
    if(!validatePayePaymentMonth(month)||!record.confirmed_by||!record.confirmed_at||month>=currentMonth){
      review.push({reason:"confirmed_completed_payment_month_required"});continue;
    }
    if(seen.has(month))continue;
    seen.add(month);
    const start=month+"-01";
    const end=new Date(start+"T00:00:00Z");
    end.setUTCMonth(end.getUTCMonth()+1,0);
    const periodEnd=end.toISOString().slice(0,10);
    if(start<rule.effective_from||(rule.effective_to&&periodEnd>rule.effective_to)){
      review.push({paymentMonth:month,reason:"rule_effective_period_review_required"});continue;
    }
    const preview=previewPayeRemittance({paymentMonth:month,transitionReview:month==="2026-07"});
    if(preview.status!=="preview"){review.push({paymentMonth:month,reason:preview.reason});continue;}
    occurrences.push({periodKey:month,periodStart:start,periodEnd,dueAt:preview.dueDate,basis:{
      formula:"confirmed_payment_month_end_plus_14_next_business_day",
      paymentMonth:month,baseDueDate:preview.baseDueDate,calendarSource:"https://gov.bw/public-holidays",
      calendarSourceAct:"Public Holidays Act, Cap. 03:07, Schedule",
      calendarCoverageYear:Number(preview.dueDate.slice(0,4)),confirmedAt:record.confirmed_at
    }});
  }
  if(!occurrences.length&&!review.length)review.push({reason:"confirmed_payment_month_required"});
  return {occurrences,review};
}
