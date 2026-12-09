// Shared read-only qualification for the existing private runner and its protected deploy.
export async function verifyEmployeeOwnerStagingSchema(read){
 const tables=['employee_daily_cash_reports','employee_daily_cash_history','employee_daily_reimbursements','employee_daily_cash_state','business_memory_items','business_memory_events','notification_outbox'];
 const objects=await read('SELECT name,type,sql FROM sqlite_master WHERE name IN ('+[...tables,'memberships','sessions'].map(()=>'?').join(',')+')',[...tables,'memberships','sessions']);
 const byName=new Map(objects.map(row=>[row.name,row]));
 if(tables.some(name=>byName.get(name)?.type!=='table'))throw Error('Owner daily reporting staging schema required');
 for(const name of ['memberships','sessions']){const row=byName.get(name);if(!row||(/CHECK\s*\(\s*role\b/i.test(row.sql)&&!row.sql.includes("'owner'")))throw Error('Owner session staging schema required');}
 const guards=['employee_daily_cash_report_tenant_insert','employee_daily_cash_report_tenant_update','employee_daily_cash_history_tenant_guard','employee_daily_reimbursement_tenant_guard','employee_daily_cash_legacy_period_lock','trg_business_memory_source_immutable','uq_business_memory_active_key','notification_outbox_external_dedupe_uq'];
 for(const table of ['employee_daily_cash_reports','employee_cash_entries','employee_cash_counts','employee_reporting_access','employees'])for(const action of ['insert','update','delete'])guards.push('daily_cash_state_'+table+'_'+action);
 const present=await read('SELECT name FROM sqlite_master WHERE name IN ('+guards.map(()=>'?').join(',')+')',guards),names=new Set(present.map(row=>row.name));
 if(guards.some(name=>!names.has(name)))throw Error('Owner daily reporting staging guards required');
 for(const [table,columns] of Object.entries({employee_daily_cash_reports:'id,tenant_id,employee_id,location_id,revision,status,payload_json,totals_json,warnings_json,opening_minor,expected_minor,counted_minor,opening_provisional,last_event_id',employee_daily_cash_history:'report_id,tenant_id,employee_id,revision,actor_id,snapshot_json,request_key,request_json',employee_daily_reimbursements:'id,tenant_id,report_id,expense_id,amount_minor',employee_daily_cash_state:'tenant_id,version',business_memory_items:'id,tenant_id,namespace,memory_key,value_json,status',business_memory_events:'id,tenant_id,memory_item_id,event_type,actor_user_id,value_hash',notification_outbox:'id,tenant_id,recipient_ref,channel,template_key,subject,payload_json,status,dedupe_key,created_at'}))await read('SELECT '+columns+' FROM '+table+' LIMIT 0',[]);
 return {tables:tables.length,guards:guards.length,ownerSessions:true};
}
