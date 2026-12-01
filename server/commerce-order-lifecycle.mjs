// Pure transition policy, not an authorization or persistence boundary.
// Caller must authenticate actor, verify evidence and atomically compare/update status.
const rules = Object.freeze({
 pending_payment: {confirm_payment:'paid',cancel:'cancelled'},
 paid: {start_packing:'packing',confirm_refund:'refunded'},
 packing: {mark_ready:'ready',confirm_refund:'refunded'},
 ready: {confirm_collection:'collected',confirm_refund:'refunded'},
 collected: {}, cancelled: {}, refunded: {}
});
export function nextOrderStatus(order, event, scope) {
 if (!order || !event || !scope || !scope.tenantId || !order.orderId ||
 order.tenantId !== scope.tenantId || event.orderId !== order.orderId ||
 event.tenantId !== scope.tenantId) throw new Error('Scope mismatch');
 if (!Object.hasOwn(rules,order.status) || !Object.hasOwn(rules[order.status],event.type)) throw new Error('Invalid transition');
 if (['start_packing','mark_ready','confirm_collection'].includes(event.type) &&
 (!scope.pointId || scope.pointId !== order.pointId)) throw new Error('Collection point mismatch');
 if (event.type === 'confirm_payment' || event.type === 'confirm_refund') {
  if (event.verified !== true || typeof event.evidenceId !== 'string' || !event.evidenceId.trim() ||
  event.currency !== 'BWP' || !Number.isSafeInteger(order.totalMinor) || order.totalMinor <= 0 ||
  event.amountMinor !== order.totalMinor) throw new Error('Invalid financial evidence');
 }
 if (event.type === 'confirm_collection' && (event.verified !== true || typeof event.evidenceId !== 'string' || !event.evidenceId.trim())) throw new Error('Invalid collection evidence');
 return rules[order.status][event.type];
}
