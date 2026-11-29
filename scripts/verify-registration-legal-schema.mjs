// Read-only production predeploy gate. No migration or provider calls.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export const REGISTRATION_LEGAL_SCHEMA_QUERY="SELECT type,name,sql FROM sqlite_master WHERE name IN ('registration_legal_acceptances','registration_legal_acceptances_no_update') ORDER BY type,name";
const canonical=rows=>rows.map(({type,name,sql})=>({type,name,sql:String(sql||'').replace(/\s+/g,'').toLowerCase()})).sort((a,b)=>a.name.localeCompare(b.name));
function expectedSchema(){
 const db=new DatabaseSync(':memory:');
 try{db.exec(readFileSync(new URL('../cloudflare/migrations/20261129_registration_legal_acceptance.sql',import.meta.url),'utf8'));return canonical(db.prepare(REGISTRATION_LEGAL_SCHEMA_QUERY).all());}
 finally{db.close();}
}
const expected=JSON.stringify(expectedSchema());
export function verifyRegistrationLegalSchema(rows){
 if(!Array.isArray(rows)||JSON.stringify(canonical(rows))!==expected)throw Error('registration_legal_schema_unqualified');
 return {registrationLegalSchemaReady:true};
}
export async function verifyRemoteRegistrationLegalSchema({accountId,databaseId,token,fetchImpl=fetch}){
 if(!/^[a-f0-9]{32}$/i.test(accountId||'')||!/^([a-f0-9]{8}-)([a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(databaseId||'')||!token)throw Error('registration_legal_schema_credentials_missing');
 const response=await fetchImpl('https://api.cloudflare.com/client/v4/accounts/'+accountId+'/d1/database/'+databaseId+'/query',{
  method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
  body:JSON.stringify({sql:REGISTRATION_LEGAL_SCHEMA_QUERY}),signal:AbortSignal.timeout(12000)
 });
 if(!response.ok)throw Error('registration_legal_schema_read_failed');
 const payload=await response.json();
 if(payload?.success!==true||payload.result?.length!==1||payload.result[0]?.success!==true)throw Error('registration_legal_schema_read_unqualified');
 return verifyRegistrationLegalSchema(payload.result[0].results);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await verifyRemoteRegistrationLegalSchema({accountId:process.env.CLOUDFLARE_ACCOUNT_ID,databaseId:process.env.D1_DATABASE_ID,token:process.env.CLOUDFLARE_API_TOKEN})));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
