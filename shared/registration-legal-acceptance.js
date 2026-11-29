// Current published notices only. A version/content change requires reviewed
// public copy, coordinated clients and a separately approved rollout.
export const REGISTRATION_LEGAL_VERSION="2026-10-14";
export const REGISTRATION_LEGAL_CONTENT=Object.freeze({
 termsSha256:"438716c3a8b3abcbff811433e8aef4b874a86c0e8686905d87704149e6b2ea16",
 privacySha256:"9cb08a5529af34e430435a4706d87a2aeb56356dd2220620dce17e2c0c560dfc"
});
export function validRegistrationLegalAcceptance(value){
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&
  value.accepted===true&&value.version===REGISTRATION_LEGAL_VERSION;
}
export function registrationLegalAcceptanceValues(tenantId,userId){
 return [tenantId,userId,REGISTRATION_LEGAL_VERSION,REGISTRATION_LEGAL_VERSION,
  REGISTRATION_LEGAL_CONTENT.termsSha256,REGISTRATION_LEGAL_CONTENT.privacySha256];
}
export const REGISTRATION_LEGAL_INSERT_D1=`INSERT INTO registration_legal_acceptances
 (tenant_id,user_id,terms_version,privacy_version,terms_sha256,privacy_sha256)
 VALUES(?,?,?,?,?,?)`;
export const REGISTRATION_LEGAL_INSERT_PG=`insert into registration_legal_acceptances
 (tenant_id,user_id,terms_version,privacy_version,terms_sha256,privacy_sha256)
 values($1,$2,$3,$4,$5,$6)`;
