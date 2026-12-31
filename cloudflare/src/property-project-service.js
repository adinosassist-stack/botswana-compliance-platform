import {derivePropertyProjectIdentity} from "./property-project-identity.js";
// Internal service, not an HTTP route. Repository must implement atomic compare-and-create
// with canonical quote/acceptance rechecks, uniqueness and audit in one transaction.
export async function createPropertyProject({auth,reference,repository}){
 if(!auth?.tenant_id||!auth?.user_id||auth.role!=="owner")throw new Error("forbidden");
 const ref={tenantId:auth.tenant_id,quoteId:reference?.quoteId,revision:reference?.revision,totalMinor:reference?.totalMinor};
 const quote=await repository.readQuote(ref.tenantId,ref.quoteId);
 const acceptance=await repository.readAcceptance(ref.tenantId,ref.quoteId,ref.revision);
 const projectId=await derivePropertyProjectIdentity(ref,quote,acceptance);
 return repository.createWithAuditAtomically(Object.freeze({...ref,projectId,actorId:auth.user_id}));
}
