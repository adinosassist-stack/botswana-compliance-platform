import assert from "node:assert/strict";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { seedCompanyLogoBrowserFixtures } from "../cloudflare/src/company-logo-browser-staging-fixtures.js";

import { qualifyCompanyLogoOwnerSignIn } from "./company-logo-browser-auth-preflight.mjs";

const database = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b";
const root = "https://api.cloudflare.com/client/v4/accounts/ddd23cab31928a4bb3d4998df9b26d1d/d1/database/" + database;
const identities = [
  { tenantId: "341982c4-88b9-4dbf-bd75-20497ff7310a", userId: "12fa67ef-b2a9-4160-a954-8e812b06d33c" },
  { tenantId: "6394d38e-a7ca-485a-8073-9548289773f1", userId: "d845cdfc-4c51-4ab8-8266-609da158a537" },
];

function protectedPasswordHash(password) {
  assert.ok(typeof password === "string" && password.length >= 18 && password.length <= 128 &&
    !/[\r\n]/.test(password), "Synthetic owner password must be 18–128 characters on one line");
  const salt = randomBytes(16);
  const digest = pbkdf2Sync(password, salt, 100000, 32, "sha256");
  return `pbkdf2$100000$${salt.toString("base64")}$${digest.toString("base64")}`;
}

async function qualifyPasswords(passwords) {
  assert.notEqual(...passwords, "Synthetic owner passwords must be distinct");
  const fixtures = identities.map((identity, index) => ({
    ...identity,
    passwordHash: protectedPasswordHash(passwords[index]),
  }));
  await qualifyCompanyLogoOwnerSignIn(database, fixtures, passwords);
  console.log(JSON.stringify({ phase: "private_owner_sign_in_verified", owners: fixtures.length }));
  return fixtures;
}

async function request(url, token, label, body) {
  assert.ok(token && token === token.trim() && !/\s/.test(token), label + " credential missing or malformed");
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.ok(response.ok, label + " HTTP " + response.status);
  return response.json();
}

async function run(env) {
  const read = env.LOGO_STAGING_READ_TOKEN;
  const write = env.LOGO_STAGING_D1_WRITE_TOKEN;
  const sha = env.EXPECTED_MAIN_SHA;
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.equal(env.LOGO_FIXTURE_AUTHORIZATION, "SEED_PRIVATE_COMPANY_LOGO_BROWSER_FIXTURES");
  const fixtures = await qualifyPasswords([env.LOGO_SYNTHETIC_OWNER_A_PASSWORD, env.LOGO_SYNTHETIC_OWNER_B_PASSWORD]);
  assert.ok(write && write === write.trim() && !/\s/.test(write), "D1 write credential missing or malformed");

  async function d1(path, token, body) {
    const data = await request(root + path, token, "Isolated Company Logo D1 " + path, body);
    assert.equal(data.success, true, "D1 rejected the request");
    if (body) assert.ok(data.result?.length && data.result.every(item => item.success === true),
      "D1 batch or query was unsuccessful");
    return data.result;
  }

  async function currentMain() {
    const branch = await request(
      "https://api.github.com/repos/adinosassist-stack/botswana-compliance-platform/branches/main",
      env.GITHUB_TOKEN, "GitHub main readback",
    );
    assert.equal(branch.commit?.sha, sha, "Main advanced");
  }

  const readQuery = async statement => (await d1("/query", read, statement))[0];
  const db = {
    prepare(sql) {
      const statement = { sql };
      return {
        bind(...params) { return { sql, params }; },
        all: () => readQuery(statement),
        first: async () => (await readQuery(statement)).results?.[0] ?? null,
      };
    },
    async batch(batch) {
      await currentMain();
      const recoveryTimestamp = new Date().toISOString();
      const recovery = await d1("/time_travel/bookmark", read);
      assert.ok(typeof recovery.bookmark === "string" && recovery.bookmark, "D1 recovery bookmark unavailable");
      console.log(JSON.stringify({ phase: "before_write", database, recoveryTimestamp, sourceSha: sha }));
      return d1("/query", write, { batch });
    },
  };

  assert.equal((await d1("", read)).uuid, database, "D1 metadata identity differs");
  const rateLimits = await readQuery({ sql: "SELECT count(*) AS count FROM auth_rate_limits" });
  assert.equal(rateLimits.results?.[0]?.count, 0, "Company Logo auth rate limits must be empty");
  await seedCompanyLogoBrowserFixtures({ APP_ENV: "staging", LOGO_STAGING_D1_ID: database, DB: db }, fixtures);
  const rows = await readQuery({ sql: "SELECT u.id AS userId, m.tenant_id AS tenantId, m.role, m.status " +
    "FROM users u JOIN memberships m ON m.user_id=u.id ORDER BY m.tenant_id" });
  const expected = identities.map(identity => ({ ...identity, role: "owner", status: "active" }))
    .sort((left, right) => left.tenantId.localeCompare(right.tenantId));
  assert.deepEqual(rows.results, expected, "Synthetic identity readback differs");
  const sessions = await readQuery({ sql: "SELECT count(*) AS count FROM sessions" });
  assert.equal(sessions.results?.[0]?.count, 0, "Fixture seed unexpectedly created a session");
  const integrity = await readQuery({ sql: "PRAGMA foreign_key_check" });
  assert.deepEqual(integrity.results, [], "Foreign-key violations");
  console.log(JSON.stringify({ phase: "verified", database, sourceSha: sha, fixtures: identities }));
}

try {
  if (process.argv[2] === "--offline-auth-preflight") {
    await qualifyPasswords([randomBytes(24).toString("hex"), randomBytes(24).toString("hex")]);
  } else {
    await run(process.env);
  }
} catch (error) {
  const reason = String(error?.message ?? "");
  const safe = /^(?:Isolated Company Logo D1 [a-z_/]* HTTP [0-9]{3}|GitHub main readback HTTP [0-9]{3}|Main advanced|D1 write credential missing or malformed|Owner [12] (?:login failed \(auth worker HTTP (?:[0-9]{3}|not reached)\)|session lookup failed)|Synthetic owner passwords must be distinct|Synthetic owner password must be 18–128 characters on one line)$/.test(reason);
  console.error(safe ? reason : "Company Logo synthetic fixture verification failed");
  process.exitCode = 1;
}
