/** Credential-free, offline qualification of the exact hosted versions-upload
 * profiles. The runner cannot authorize a deployment or issue a provider request. */
import {execFileSync} from "node:child_process";
import {mkdtempSync, writeFileSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {bindRelease747Profile} from "./release-747-protected-staging-integration.mjs";
import {dockActivationStep, hostedDocumentProfileArgs, readDockActivationFailure} from "./dock-hosted-document-activation.mjs";

const directory = mkdtempSync(join(tmpdir(), "dock-document-offline-"));
const env = {PATH: process.env.PATH, HOME: directory, CI: "true", WRANGLER_SEND_METRICS: "false"};
const options = {env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000};
const release747Overlay=process.env.THEBE_747_INTEGRATION_ROOT;
const suffix = "0123456789abcdef0123456789abcdef";
try {
  for (const role of ["backend", "workspace"]) {
    const config = join(directory, role + ".json");
    const secretFile = join(directory, role + "-secrets.json");
    const outdir = join(directory, role + "-bundle");
    const profile = await dockActivationStep(role, "profile_build", () =>
      execFileSync("python3", hostedDocumentProfileArgs(role, suffix, Date.now() + 600000,
        "https://synthetic-offline.cloudflareaccess.com", "a".repeat(64),Boolean(release747Overlay)), options), {command: true});
    const secrets = role === "backend"
      ? {SESSION_SECRET: "offline-placeholder", OPENAI_API_KEY: "offline-placeholder"}
      : {SESSION_SECRET: "offline-placeholder", DOCK_DOCUMENT_WINDOW_INVITATION: "offline-placeholder",
        DOCK_DOCUMENT_WINDOW_TESTER_EMAIL: "offline@example.invalid", DOCK_DOCUMENT_WINDOW_CONTROL: "offline-placeholder",
        DOCK_DOCUMENT_WINDOW_SESSION_HASH: "offline-placeholder", DOCK_DOCUMENT_WINDOW_CSRF: "offline-placeholder"};
    writeFileSync(config, release747Overlay?JSON.stringify(bindRelease747Profile(JSON.parse(profile),role,release747Overlay,"https://synthetic-offline.cloudflareaccess.com","a".repeat(64))):profile, {mode: 0o600});
    writeFileSync(secretFile, JSON.stringify(secrets), {mode: 0o600});
    const output = await dockActivationStep(role, "version_upload", () =>
      execFileSync(process.execPath, [resolve("node_modules/wrangler/bin/wrangler.js"),
        "versions", "upload", "--dry-run", "--config", config, "--secrets-file", secretFile, "--outdir", outdir],
      options), {command: true});
    // Require both the CLI's offline confirmation and an on-disk bundle.
    await dockActivationStep(role, "version_readback", () => {
      if (!output.includes("--dry-run: exiting now.") || !readdirSync(outdir).some(name => /\.(?:js|mjs)$/.test(name))) {
        throw Error("offline_bundle_unverified");
      }
    });
    const size = output.match(/Total Upload: ([0-9.]+) KiB \/ gzip: ([0-9.]+) KiB/);
    console.log(JSON.stringify({phase:"hosted_document_bundle_qualified",role,
      ...(size?{uploadKiB:Number(size[1]),gzipKiB:Number(size[2])}:{})}));
  }
} catch (error) {
  console.error(JSON.stringify({phase:"hosted_document_bundle_failed",activation:readDockActivationFailure(error)??{reason:"step_failed"}}));
  process.exitCode = 1;
} finally {
  rmSync(directory,{recursive:true,force:true});
}

