// Pure validation only; approval and ownership must be verified by the caller.
function required(v,max=200){if(typeof v!=="string"||!v.trim()||v.length>max)throw new TypeError("Invalid text");return v.trim();}
export function validateFinishSelection(input){
 return Object.freeze({projectId:required(input.projectId),room:required(input.room),category:required(input.category),specification:required(input.specification,2000),reference:required(input.reference)});
}
export function calculateVariation(input){
 const {contractMinor,deltaMinor}=input;
 if(!Number.isSafeInteger(contractMinor)||contractMinor<0||!Number.isSafeInteger(deltaMinor))throw new TypeError("Invalid currency amount");
 const revised=BigInt(contractMinor)+BigInt(deltaMinor);
 if(revised<0n||revised>BigInt(Number.MAX_SAFE_INTEGER))throw new RangeError("Invalid revised contract");
 return Object.freeze({proposalRevisionId:required(input.proposalRevisionId),scope:required(input.scope,2000),deltaMinor,proposedContractMinor:Number(revised)});
}
