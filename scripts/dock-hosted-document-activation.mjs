/** Shared, staging-only upload inputs and bounded diagnostics. No credentials or
 * remote output are ever included in an activation diagnostic. */
const roles = new Set(["backend", "workspace"]);
const steps = new Set(["profile_build", "profile_write", "main_before_upload", "version_upload",
  "version_readback", "main_before_deploy", "version_deploy"]);
const diagnostics = new WeakMap();

export function hostedDocumentProfileArgs(role, suffix, deadline, accessTeamOrigin, accessAudience, compatibleDocument=false) {
  if (!roles.has(role)) throw Error("document_window_profile_role_invalid");
  return ["scripts/build-dock-staging-research-config.py", role, suffix,
    ...(role === "workspace" ? ["--access-team-origin", accessTeamOrigin, "--access-audience", accessAudience] : []),
    "--document-exports", "--hosted-document-browser", "--document-window-deadline", String(deadline),
    ...(compatibleDocument ? ["--compatible-document-storage"] : [])];
}

export function dockActivationFailure(role, step, error, command = false) {
  if (!roles.has(role) || !steps.has(step)) throw Error("document_window_activation_diagnostic_invalid");
  const fields = {role, step, reason: "step_failed"};
  if (command) {
    fields.reason = error?.code === "ETIMEDOUT" ? "timeout" :
      error?.code === "ENOBUFS" ? "output_limit" :
      Number.isInteger(error?.status) && error.status >= 0 && error.status <= 255 ? "exit_status" : "execution_error";
    if (fields.reason === "exit_status") fields.exitStatus = error.status;
    // Only Wrangler's numeric provider code format, never its message, URL,
    // stdout, stderr, signal, command line or exception properties.
    if (step === "version_upload" || step === "version_deploy") {
      const output = [error?.stdout, error?.stderr].map(value =>
        typeof value === "string" ? value : Buffer.isBuffer(value) ? value.toString("utf8") : "").join("\n");
      const codes = [...new Set([...output.matchAll(/\[code: ([0-9]{4,6})\]/g)].map(match => Number(match[1])))].slice(0, 3);
      if (codes.length) fields.providerCodes = Object.freeze(codes);
    }
  }
  const failure = Error("document_window_activation_failed");
  diagnostics.set(failure, Object.freeze(fields));
  return failure;
}

export function readDockActivationFailure(error) {
  return diagnostics.get(error);
}

export async function dockActivationStep(role, step, operation, {command = false} = {}) {
  try {
    return await operation();
  } catch (error) {
    throw dockActivationFailure(role, step, error, command);
  }
}

/** Qualify both local profiles before any hosted version is uploaded. */
export async function prepareThenUploadHostedDocument({prepare, upload}) {
  const prepared = new Map();
  for (const role of ["backend", "workspace"]) prepared.set(role, await prepare(role));
  for (const role of ["backend", "workspace"]) await upload(role, prepared.get(role));
}
