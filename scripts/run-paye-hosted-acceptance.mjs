import { closeTail } from "./paye-hosted-tail.mjs";
import {spawnSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const account = "ddd23cab31928a4bb3d4998df9b26d1d";
const database = "20c0d37e-552e-438f-a56d-3f12c27d38e2";
const databaseName = "bw-compliance-os-regulatory-staging";
const target = "bw-regulatory-paye-private-staging";
const caller = target + "-caller";
const root = name => "/workers/scripts/" + name;
const env = process.env;

function check(condition, error) {
  if (!condition) throw new Error(error);
}

async function call(method, path, body, missing = false) {
  const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + path, {
    method, redirect: "error", signal: AbortSignal.timeout(30000),
    headers: {Authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN, "Content-Type": "application/json"},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  if (missing && response.status === 404) return null;
  check(response.ok, "cloudflare_" + method + "_" + response.status);
  if (response.status === 204) return {};
  const data = await response.json();
  check(data.success === true, "cloudflare_request_failed");
  return data.result;
}

function assertMain() {
  const sha = spawnSync("gh", ["api", "repos/adinosassist-stack/botswana-compliance-platform/git/ref/heads/main",
    "--jq", ".object.sha"], {encoding: "utf8", timeout: 20000});
  check(sha.status === 0 && sha.stdout.trim() === env.GITHUB_SHA, "current_main_changed");
}

async function assertPrivate(name, service) {
  const endpoints = root(name);
  const [access, settings, domains] = await Promise.all([
    call("GET", endpoints + "/subdomain"), call("GET", endpoints + "/settings"),
    call("GET", "/workers/domains?service=" + name),
  ]);
  check(access?.enabled === false && access.previews_enabled === false &&
    Array.isArray(domains) && domains.length === 0, "worker_has_public_ingress");
  const db = settings?.bindings?.find(binding => binding.name === "DB");
  check(db?.type === "d1" && db.id === database, "worker_database_binding_mismatch");
  if (service) {
    const binding = settings.bindings.find(item => item.name === "TARGET");
    check(binding?.type === "service" && binding.service === target, "caller_service_binding_mismatch");
  }
}

function deploy(config, credentials, minute) {
  assertMain();
  const args = ["node_modules/wrangler/bin/wrangler.js", "deploy", "--config", config,
    "--secrets-file", credentials];
  if (minute) args.push("--var", "QUALIFICATION_MINUTE_MS:" + minute);
  const result = spawnSync(process.execPath, args, {stdio: "ignore", timeout: 90000});
  check(result.status === 0, "private_worker_deploy_failed");
}

async function openTail(url) {
  const endpoint = new URL(url);
  check(endpoint.protocol === "wss:" && !endpoint.username && !endpoint.password, "invalid_tail_url");
  const socket = new WebSocket(endpoint, "trace-v1");
  socket.binaryType = "arraybuffer";
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("tail_open_timeout")), 15000);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        try {
          socket.send(JSON.stringify({debug: false}));
          resolve();
        } catch {
          reject(new Error("tail_initialization_failed"));
        }
      }, {once: true});
      socket.addEventListener("error", () => {clearTimeout(timer); reject(new Error("tail_open_failed"));}, {once: true});
    });
    return socket;
  } catch (error) {
    socket.close();
    throw error;
  }
}

function waitForReceipt(socket, deadline) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("hosted_receipt_timeout")), Math.max(0, deadline - Date.now()));
    socket.addEventListener("message", event => {
      try {
        const payload = JSON.parse(typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data));
        for (const item of payload.logs ?? []) {
          for (const part of Array.isArray(item.message) ? item.message : [item.message]) {
            let value;
            try {value = typeof part === "string" ? JSON.parse(part) : part;} catch {continue;}
            if (value?.event === "paye_hosted_acceptance" && value.fixturesRemoved === true &&
                value.paymentMonth === "2026-10" && value.dueDate === "2026-11-16" &&
                value.confirmations === 1 && value.obligations === 1 && value.tenantIsolation === true) {
              clearTimeout(timer);
              resolve();
            }
          }
        }
      } catch { /* Ignore unrelated Tail messages. */ }
    });
    socket.addEventListener("close", () => {clearTimeout(timer); reject(new Error("tail_closed"));}, {once: true});
  });
}

async function assertEmptyFixtures() {
  const response = await call("POST", "/d1/database/" + database + "/query", {
    sql: "SELECT (SELECT count(*) FROM tenants) AS tenants, (SELECT count(*) FROM regulatory_rules) AS rules, (SELECT count(*) FROM paye_payment_month_confirmations) AS confirmations, (SELECT count(*) FROM audit_events) AS audit_events",
  });
  const counts = response?.[0]?.results?.[0];
  check(counts?.tenants === 0 && counts.rules === 0 && counts.confirmations === 0 && counts.audit_events === 0,
    "staging_fixtures_not_empty");
}

async function main() {
  check(env.GITHUB_ACTIONS === "true" && env.GITHUB_REF === "refs/heads/main" &&
    env.GITHUB_EVENT_NAME === "workflow_dispatch" && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? "") &&
    env.EXPECTED_SHA === env.GITHUB_SHA && env.CONFIRMATION === "RUN_PAYE_HOSTED_STAGING_ONLY" &&
    env.CLOUDFLARE_API_TOKEN && env.REGULATORY_STAGING_D1_ID === database &&
    env.REGULATORY_STAGING_D1_NAME === databaseName && !!env.PRODUCTION_D1_DATABASE_ID &&
    env.PRODUCTION_D1_DATABASE_ID !== database, "protected_staging_gate_failed");
  assertMain();
  const identity = await call("GET", "/d1/database/" + database);
  check(identity?.uuid === database && identity.name === databaseName, "staging_identity_mismatch");
  await assertEmptyFixtures();
  for (const name of [target, caller]) {
    check((await call("GET", root(name) + "/settings", undefined, true)) === null, "worker_name_already_used");
  }
  const dir = mkdtempSync(join(tmpdir(), "paye-staging-"));
  const secrets = join(dir, "secrets.json");
  const session = randomBytes(48).toString("hex");
  const created = [];
  let socket, tailId;
  try {
    writeFileSync(secrets, JSON.stringify({
      SESSION_SECRET: session, AUDIT_INTEGRITY_SECRET: randomBytes(48).toString("hex"),
    }), {mode: 0o600});
    created.push(target);
    deploy("cloudflare/wrangler.regulatory-paye-private-staging.toml", secrets);
    await assertPrivate(target, false);
    const minute = (Math.floor(Date.now() / 60000) + 20) * 60000;
    writeFileSync(secrets, JSON.stringify({SESSION_SECRET: session}), {mode: 0o600});
    created.push(caller);
    deploy("cloudflare/wrangler.regulatory-paye-private-staging-caller.toml", secrets, minute);
    await assertPrivate(caller, true);
    const tail = await call("POST", root(caller) + "/tails", {});
    check(tail?.id && tail.url, "tail_missing");
    tailId = tail.id;
    socket = await openTail(tail.url);
    assertMain();
    check(Date.now() < minute - 16 * 60000, "scheduled_window_too_close");
    const receipt = waitForReceipt(socket, minute + 90000);
    receipt.catch(() => {});
    const scheduled = new Date(minute);
    const cron = scheduled.getUTCMinutes() + " " + scheduled.getUTCHours() + " * * *";
    await call("PUT", root(caller) + "/schedules", [{cron}]);
    await receipt;
  } finally {
    const errors = [];
    const cleanup = async (label, action) => {
      try {await action();} catch {errors.push(label);}
    };
    await closeTail(socket);
    if (created.includes(caller)) await cleanup("schedule", async () => {
      if (await call("GET", root(caller) + "/schedules", undefined, true)) {
        await call("PUT", root(caller) + "/schedules", []);
      }
    });
    if (tailId) await cleanup("tail", () => call("DELETE", root(caller) + "/tails/" + encodeURIComponent(tailId), undefined, true));
    for (const name of created.reverse()) {
      await cleanup("worker", async () => {
        await call("DELETE", root(name), undefined, true);
        check((await call("GET", root(name) + "/settings", undefined, true)) === null, "worker_cleanup_unverified");
      });
    }
    rmSync(dir, {recursive: true, force: true});
    await cleanup("fixtures", assertEmptyFixtures);
    check(errors.length === 0, "cleanup_incomplete:" + errors.join(","));
  }
  process.stdout.write("Hosted PAYE passed: authenticated persistence, duplicate retries, 2026-11-16 deadline, tenant isolation and cleanup.\\n", () => process.exit(0));
}

main().catch(error => {
  process.stderr.write("Protected PAYE acceptance failed: " + (error instanceof Error ? error.message : "unknown") + "\\n", () => process.exit(1));
});
