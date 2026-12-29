// Pure estimate calculation foundation. No persistence, routes or authorization.
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
function boundedInteger(value, name, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(name);
  return BigInt(value);
}
function safeNumber(value) {
  if (value > MAX || value < 0n) throw new RangeError("estimate total overflow");
  return Number(value);
}
// Quantities are integer thousandths of a unit; rates are integer currency minor units.
// Round half up per line, then sum the rounded lines. No implicit tax or market rates.
export function calculatePropertyEstimate(lines) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 500) throw new RangeError("estimate lines");
  let total = 0n;
  const calculated = Array.from(lines, line => {
    if (!line || typeof line !== "object" || !["material", "labour", "other"].includes(line.kind)) throw new TypeError("line kind");
    if (typeof line.description !== "string" || !line.description.trim() || line.description.length > 240) throw new TypeError("description");
    const quantity = boundedInteger(line.quantityMilli, "quantity", 1);
    const rate = boundedInteger(line.rateMinor, "rate");
    const amount = (quantity * rate + 500n) / 1000n;
    total += amount;
    return Object.freeze({kind:line.kind, description:line.description.trim(), quantityMilli:line.quantityMilli, rateMinor:line.rateMinor, amountMinor:safeNumber(amount)});
  });
  return Object.freeze({lines:Object.freeze(calculated), subtotalMinor:safeNumber(total)});
}
