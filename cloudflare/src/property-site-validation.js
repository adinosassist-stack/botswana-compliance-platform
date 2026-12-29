// Source-only validation; callers must enforce tenant ownership and authorization.
function required(value,max=200) {
  if(typeof value!=="string"||!value.trim()||value.length>max) throw new TypeError("Invalid text");
  return value.trim();
}
function quantity(value) {
  if(!Number.isSafeInteger(value)||value<0) throw new TypeError("Invalid quantity");
  return value;
}
export function validateContractorAssignment(input) {
  return Object.freeze({projectId:required(input.projectId),personId:required(input.personId),scope:required(input.scope,2000)});
}
export function validateSiteDiary(input) {
  const date=required(input.date,10);
  const time=Date.parse(date+"T00:00:00Z");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==date) throw new TypeError("Invalid diary date");
  const progress=input.progress;
  if(!Number.isInteger(progress)||progress<0||progress>100) throw new RangeError("Invalid progress");
  return Object.freeze({projectId:required(input.projectId),date,progress,notes:required(input.notes,4000)});
}
export function validateMaterialDelivery(input) {
  const ordered=quantity(input.orderedMilli),received=quantity(input.previouslyReceivedMilli),delivery=quantity(input.deliveryMilli);
  if(!ordered||!delivery||received>ordered||delivery>ordered-received) throw new RangeError("Delivery exceeds outstanding order or is empty");
  return Object.freeze({orderLineId:required(input.orderLineId),deliveryMilli:delivery,remainingMilli:ordered-received-delivery});
}
