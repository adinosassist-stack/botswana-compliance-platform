// Fixed diagnostic vocabulary; never expose response bodies, identifiers or raw errors.
export const VOICE_CONTROL_RESULT_HEADER = "x-dock-voice-control-result";
export const VOICE_CONTROL_MUTATION_CODES = Object.freeze([
  "database_identity_unqualified", "database_binding_required",
  "fixture_cleanup_unconfirmed", "fixture_batch_unconfirmed",
  "voice_fixture_deadline_invalid", "voice_fixture_session_revocation_unconfirmed",
  "voice_window_expired", "voice_window_not_expired",
]);
export function voiceControlFailureKind(response) {
  const {status, headers} = response;
  const code = headers.get(VOICE_CONTROL_RESULT_HEADER);
  if(status===404) return ["scope_rejected","body_rejected"].includes(code) ? code : "access_or_control_rejected";
  if(status===409) return VOICE_CONTROL_MUTATION_CODES.includes(code) ? code : "mutation_unverified";
  if(status>=300&&status<400) return "access_redirect";
  if(status===401||status===403) return "access_denied";
  if(status===429) return "rate_limited";
  if(status>=500&&status<600) return "upstream_unavailable";
  return "unexpected_status";
}
