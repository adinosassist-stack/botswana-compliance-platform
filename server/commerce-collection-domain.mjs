// Offline domain primitives only. Requires authenticated staff, rate limits,
// secret storage, and atomic credential consumption with order transition.
import {randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
function binding(scope) {
 const fields=['tenantId','orderId','pointId'].map(k=>scope?.[k]);
 if(fields.some(v=>typeof v!=='string'||!v.trim())) throw new Error('Invalid scope');
 return fields;
}
function digest(secret,scope,token,expiresAt) {
 if(!Buffer.isBuffer(secret)||secret.length<32) throw new Error('Invalid secret');
 return createHmac('sha256',secret).update(JSON.stringify([...binding(scope),token,expiresAt])).digest();
}
export function issueCollectionCredential(secret,scope,now,ttl=86400000) {
 if(!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(ttl)||ttl<1||ttl>604800000||!Number.isSafeInteger(now+ttl)) throw new Error('Invalid expiry');
 const token=randomBytes(32).toString('base64url'),expiresAt=now+ttl;
 return {token,record:{...Object.fromEntries(['tenantId','orderId','pointId'].map((k,i)=>[k,binding(scope)[i]])),expiresAt,digest:digest(secret,scope,token,expiresAt).toString('hex'),consumed:false}};
}
export function verifyCollectionCredential(secret,scope,record,token,now) {
 if(!record||record.consumed!==false||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(record.expiresAt)||now>=record.expiresAt) return false;
 if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)||typeof record.digest!=='string'||!/^[a-f0-9]{64}$/.test(record.digest)) return false;
 if(!binding(scope).every((v,i)=>v===binding(record)[i])) return false;
 return timingSafeEqual(Buffer.from(record.digest,'hex'),digest(secret,scope,token,record.expiresAt));
}
