import {validatePropertyQuoteLink} from "./property-commercial-link.js";
// Internal only: acceptance must be loaded from trusted storage, not request JSON.
// Identity alone does not provide atomicity; persistence must enforce uniqueness.
export async function derivePropertyProjectIdentity(ref,quote,acceptance){
 const link=validatePropertyQuoteLink(ref,quote);
 if(!acceptance||acceptance.tenant_id!==ref.tenantId||acceptance.quote_id!==link.quoteId||acceptance.quote_revision!==link.revision||acceptance.total_minor!==link.totalMinor||acceptance.status!=="accepted")throw new Error("accepted_quote_required");
 const bytes=new TextEncoder().encode(JSON.stringify(["property-project-v1",ref.tenantId,link.quoteId,link.revision]));
 const digest=await crypto.subtle.digest("SHA-256",bytes);
 return "prj_"+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
