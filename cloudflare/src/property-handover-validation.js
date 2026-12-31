// Pure validation only; tenant ownership and evidence must be checked by callers.
function required(v,max=200){if(typeof v!=="string"||!v.trim()||v.length>max)throw new TypeError("Invalid text");return v.trim();}
export function validateMaintenanceRequest(input){
 const priority=input.priority;
 if(!["routine","urgent","emergency"].includes(priority))throw new TypeError("Invalid priority");
 return Object.freeze({assetId:required(input.assetId),description:required(input.description,4000),priority});
}
export function evaluateHandoverChecklist(items){
 if(!Array.isArray(items)||!items.length||items.length>500)throw new TypeError("Invalid checklist");
 const ids=new Set();let open=0;
 for(const item of items){
  const id=required(item.id);
  if(ids.has(id))throw new TypeError("Duplicate item");
  ids.add(id);
  if(!["pending","passed","failed"].includes(item.status))throw new TypeError("Invalid inspection status");
  if(item.status==="passed")required(item.evidenceId);
  else open++;
 }
 return Object.freeze({total:ids.size,open,checklistComplete:open===0});
}
