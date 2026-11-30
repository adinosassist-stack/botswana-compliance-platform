// Current published notices only. A version/content change requires reviewed
// public copy, coordinated clients and a separately approved rollout.
export const REGISTRATION_LEGAL_VERSION="2026-11-29";
export const REGISTRATION_LEGAL_CONTENT=Object.freeze({
 termsSha256:"26e99a1ede7a81502e31466d3dc54d334c41f598ae6229878ab9447d9f8be1ab",
 privacySha256:"1d483f485cac8791c9179d6372a3eed6faa20566bf4eb9d35cfb6e78f31e2c9e"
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

