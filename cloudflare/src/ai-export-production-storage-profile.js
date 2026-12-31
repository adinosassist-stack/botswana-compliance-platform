/** Prepared production-only storage identity; no binding or flag is configured here.
 * Identity metadata is defense in depth; actual deployment bindings still require
 * independently reviewed, receipt-bound attestation.
 */
export const PRODUCTION_PDF_ORIGIN="https://thebedesk.com";
export const PRODUCTION_EXPORT_BUCKET="bw-ai-exports-production";
export const PRODUCTION_EXPORT_DATABASE="d0d6f2b3-6aec-4b72-8a56-dff8de90b9b5";
export function productionExportStorageReady(env){
 return env?.APP_ENV==="production"&&env.PUBLIC_ORIGIN===PRODUCTION_PDF_ORIGIN&&
   env.AI_EXPORT_PRODUCTION_DATABASE_ID===PRODUCTION_EXPORT_DATABASE&&
   env.AI_EXPORT_PRODUCTION_BUCKET===PRODUCTION_EXPORT_BUCKET&&
   typeof env.DB?.prepare==="function"&&typeof env.AI_EXPORT_DB?.prepare==="function"&&env.AI_EXPORT_DB!==env.DB&&
   !!env.EVIDENCE&&!!env.EXPORTS&&env.EXPORTS!==env.EVIDENCE&&
   ["put","get","head","delete","list"].every(k=>typeof env.EXPORTS[k]==="function");
}
