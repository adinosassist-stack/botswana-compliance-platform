// Pure domain only. Caller must load verified paid orders in a tenant-scoped transaction.
export function consolidatePaidOrders(orders, tenantId, cycleId) {
  if (!tenantId || !cycleId || !Array.isArray(orders)) throw new Error('Invalid scope');
  const seen = new Set(), groups = new Map();
  for (const order of orders) {
    if (order.tenantId !== tenantId || order.cycleId !== cycleId) throw new Error('Scope mismatch');
    if (order.status !== 'paid') continue;
    if (!order.orderId || !order.pointId || seen.has(order.orderId) || !Array.isArray(order.lines) || !order.lines.length) throw new Error('Invalid order');
    seen.add(order.orderId);
    const skus = new Set();
    for (const line of order.lines) {
      if (typeof line.sku !== 'string' || !line.sku.trim() || skus.has(line.sku) || !Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new Error('Invalid line');
      skus.add(line.sku);
      const key = JSON.stringify([order.pointId,line.sku]);
      const previous = groups.get(key)?.quantity ?? 0;
      const quantity = previous + line.quantity;
      if (!Number.isSafeInteger(quantity)) throw new Error('Quantity overflow');
      groups.set(key,{pointId:order.pointId,sku:line.sku,quantity});
    }
  }
  return {tenantId,cycleId,orderCount:seen.size,lines:[...groups.values()]};
}
