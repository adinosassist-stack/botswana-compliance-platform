const tables=['vendor_retail_lines','vendor_retail_events','vendor_retail_products'];

// Called only by the existing legal-hold/claim-checked tenant deletion coordinator.
// Return statements for its atomic batch; never delete data independently here.
export async function vendorRetailPurgeStatements(db,tenantId){
  if(!db?.prepare||typeof tenantId!=='string'||!tenantId||tenantId.length>120)
    throw Error('vendor_erasure_scope_invalid');
  const result=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('vendor_retail_lines','vendor_retail_events','vendor_retail_products')").all();
  const present=result.results??[];
  if(present.length===0)return [];
  if(present.length!==tables.length||!tables.every(name=>present.some(row=>row.name===name)))
    throw Error('vendor_erasure_schema_unqualified');
  return tables.map(table=>db.prepare('DELETE FROM '+table+' WHERE tenant_id=?').bind(tenantId));
}
