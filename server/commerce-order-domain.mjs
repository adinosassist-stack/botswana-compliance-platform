// Pure pricing domain. Inputs must come from an authorized server-side catalogue.
function integer(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError('Invalid commerce integer');
  return value;
}
export function priceOrder(lines, minimumMarginBps = 1000) {
  integer(minimumMarginBps, 0, 10000);
  if (!Array.isArray(lines) || !lines.length || lines.length > 200) throw new RangeError('Invalid basket');
  const seen = new Set();
  let revenue = 0n, cost = 0n;
  const snapshots = lines.map(line => {
    if (typeof line.sku !== 'string' || !line.sku.trim() || seen.has(line.sku)) throw new Error('Invalid or duplicate SKU');
    seen.add(line.sku);
    const quantity = integer(line.quantity, 1, 10000);
    const unitPrice = integer(line.unitPrice, 1, 100000000);
    const unitVariableCost = integer(line.unitVariableCost, 0, 100000000);
    if ((BigInt(unitPrice)-BigInt(unitVariableCost))*10000n < BigInt(unitPrice)*BigInt(minimumMarginBps)) throw new Error('Margin floor violated');
    revenue += BigInt(quantity)*BigInt(unitPrice);
    cost += BigInt(quantity)*BigInt(unitVariableCost);
    return {sku:line.sku, quantity, unitPrice, unitVariableCost};
  });
  if (revenue > BigInt(Number.MAX_SAFE_INTEGER) || cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Basket overflow');
  return {currency:'BWP', lines:snapshots, revenueMinor:Number(revenue), variableCostMinor:Number(cost), contributionMinor:Number(revenue-cost), marginBps:Number((revenue-cost)*10000n/revenue)};
}
