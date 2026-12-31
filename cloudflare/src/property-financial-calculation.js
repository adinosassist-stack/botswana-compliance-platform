// Pure arithmetic only. Inputs must come from authorized canonical records.
function amount(value) {
  if(!Number.isSafeInteger(value)||value<0) throw new TypeError("Invalid minor-unit amount");
  return BigInt(value);
}
function safe(value) {
  if(value>BigInt(Number.MAX_SAFE_INTEGER)||value<BigInt(Number.MIN_SAFE_INTEGER)) throw new RangeError("Financial overflow");
  return Number(value);
}
export function calculateProjectFinancials(input) {
  const contract=amount(input.contractMinor),budget=amount(input.budgetMinor);
  const costs=amount(input.actualCostMinor),commitments=amount(input.openCommitmentMinor);
  const receipts=amount(input.receivedMinor);
  const forecast=costs+commitments;
  return Object.freeze({
    contractMinor:safe(contract),budgetMinor:safe(budget),
    actualCostMinor:safe(costs),forecastCommittedCostMinor:safe(forecast),
    budgetRemainingMinor:safe(budget-forecast),
    forecastContributionMinor:safe(contract-forecast),
    receivableBalanceMinor:safe(contract-receipts),
    overBudget:forecast>budget
  });
}
