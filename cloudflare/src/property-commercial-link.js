// Internal pure guard. The caller must load the row from canonical tenant-scoped storage
// and independently authorize acceptance. This does not grant authority or create projects.
const validId=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,90}$/.test(v);
export function validatePropertyQuoteLink({tenantId,quoteId,revision,totalMinor},row){
 if(!validId(tenantId)||!validId(quoteId)||!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(totalMinor)||totalMinor<=0)throw new TypeError("invalid_quote_reference");
 if(!row||row.tenant_id!==tenantId||row.id!==quoteId)throw new Error("quote_not_found");
 if(row.kind!=="quote"||row.status!=="issued")throw new Error("issued_quote_required");
 if(row.revision!==revision||row.total_minor!==totalMinor)throw new Error("quote_snapshot_conflict");
 return Object.freeze({quoteId,revision,totalMinor});
}
