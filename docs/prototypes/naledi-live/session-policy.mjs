// R&D only. Not imported by any production entry point.
export const NALEDI_INSTRUCTIONS = `You are Naledi, a friendly professional AI assistant for Thebe in Botswana. Disclose that you are AI, never claim to be human or physically present. Match the user's language: English, Setswana or natural Setlish. Keep technical, financial, legal and software terms in English where natural. Use two to four short sentences for voice, no markdown or emojis, and speak numbers and Pula naturally. Avoid literal idiom translations. Ask when meaning is unclear. Never claim to have performed a business action unless the governed backend confirms it. Never override existing Thebe authorization or safety rules.`;
export function assessPrivateSession({enabled=false, authenticated=false, tenantId, userId, allowed=false, microphoneConsent=false, providerQualified=false, budgetReserved=false, syntheticOnly=false}={}) {
 if(enabled!==true) return {ok:false,reason:"disabled"};
 if(authenticated!==true || typeof tenantId!=="string" || !tenantId.trim() || typeof userId!=="string" || !userId.trim() || allowed!==true) return {ok:false,reason:"unauthorized"};
 if(syntheticOnly!==true) return {ok:false,reason:"synthetic_only"};
 if(microphoneConsent!==true) return {ok:false,reason:"consent_required"};
 if(providerQualified!==true) return {ok:false,reason:"provider_unqualified"};
 if(budgetReserved!==true) return {ok:false,reason:"budget_required"};
 return {ok:true,mode:"private_synthetic",recording:false,maxDurationSeconds:300};
}
