import {createHmac, randomBytes} from 'node:crypto';
import {createDockFixtureAdapter} from '../cloudflare/src/general-ai-dock-fixture-adapter.js';

export const ACCOUNT = 'ddd23cab31928a4bb3d4998df9b26d1d';
export const DATABASE_ID = 'c63255cf-c589-4f6b-99c7-2d2e437566b5';

// The protected runner supplies its authenticated Cloudflare API client.
export function createDockStagingD1(api, {qualifyInserts = false} = {}) {
  const endpoint = '/accounts/' + ACCOUNT + '/d1/database/' + DATABASE_ID + '/query';
  async function query(body, count) {
    let result;
    try {
      ({result} = await api('POST', endpoint, body));
    } catch (error) {
      const diagnostic = error?.dockD1Failure;
      if (!diagnostic) throw error;
      const sql = body.batch?.[0]?.sql ?? body.sql ?? "";
      const allowedTables = /\b(?:FROM|INTO)\s+(dock_staging_identity|app_state|sessions|memberships|users|tenants|ai_monthly_budget|ai_budget_reservation|ai_usage_journal|sqlite_master)\b/i;
      const table = sql.match(allowedTables)?.[1]?.toLowerCase() ?? "other";
      const verb = sql.trim().match(/^(SELECT|INSERT|DELETE)\b/i)?.[1]?.toLowerCase() ?? "other";
      const operation = body.batch ? "batch starting with " + verb : verb;
      const codes = diagnostic.codes.length ? "; Cloudflare " + diagnostic.codes.join(",") : "";
      const hint = diagnostic.messageHint ? "; " + diagnostic.messageHint : "";
      throw new Error("Dock staging D1 " + operation + " " + table + " failed (HTTP " +
        diagnostic.status + "; " + diagnostic.reason + codes + hint + ")");
    }
    if (!Array.isArray(result) || result.length !== count || result.some(row => row?.success !== true)) {
      throw new Error('Dock staging D1 query failed');
    }
    return result;
  }

  return {
    prepare(sql) {
      return {
        bind(...params) {
          const statement = {sql, params};
          return {
            statement,
            async first() {
              const [response] = await query(statement, 1);
              if (!Array.isArray(response.results)) throw new Error('Dock staging D1 rows missing');
              return response.results[0] ?? null;
            },
          };
        },
      };
    },
    async batch(statements) {
      const batch = statements.map(item => item.statement);
      if (!qualifyInserts || !batch.every(statement => /^INSERT INTO /i.test(statement.sql))) {
        return query({batch}, statements.length);
      }
      const results = [];
      for (const statement of batch) {
        const table = statement.sql.split(" ")[2].split("(")[0];
        const [response] = await query(statement, 1);
        if (response.meta?.changes !== 1) {
          throw new Error("Dock staging D1 insert " + table + " row count unverified");
        }
        console.log(JSON.stringify({phase: "dock_d1_fixture_insert_verified", table, changes: 1}));
        results.push(response);
      }
      return results;
    },
  };
}

export async function withDockStagingFixture({db, verifiedDatabaseId, sessionSecret, reportCleanup = false}, testFixture) {
  if (verifiedDatabaseId !== DATABASE_ID) throw new Error('Isolated Dock database required');
  if (typeof sessionSecret !== 'string' || sessionSecret.length < 32) {
    throw new Error('Staging session secret required');
  }
  if (typeof testFixture !== 'function') throw new TypeError('Fixture callback required');

  const suffix = randomBytes(16).toString('hex');
  const sessionToken = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  const fixture = createDockFixtureAdapter({
    db,
    databaseId: DATABASE_ID,
    qualifiedDatabaseId: verifiedDatabaseId,
    fixtureId: 'dock-fixture-' + suffix,
    tokenHash: createHmac('sha256', sessionSecret).update(sessionToken).digest('hex'),
    csrfToken,
  });
  await fixture.assertAbsent();
  try {
    await fixture.create();
    return await testFixture({
      suffix,
      userId: fixture.userId,
      tenantId: fixture.tenantId,
      sessionToken,
      csrfToken,
    });
  } finally {
    await fixture.remove();
    await fixture.assertAbsent();
    if (reportCleanup) console.log(JSON.stringify({phase: "dock_d1_fixture_cleanup_verified"}));
  }
}

export async function qualifyDockStagingD1Fixture({api, verifiedDatabaseId, assertMain}) {
  if (verifiedDatabaseId !== DATABASE_ID) throw new Error('Isolated Dock database required');
  const recoveryTimestamp = new Date().toISOString();
  const {result} = await api("GET", "/accounts/" + ACCOUNT + "/d1/database/" + DATABASE_ID + "/time_travel/bookmark");
  if (typeof result?.bookmark !== "string" || !result.bookmark) {
    throw new Error("Dock staging D1 recovery bookmark unavailable");
  }
  console.log(JSON.stringify({phase: "dock_d1_fixture_recovery_verified", recoveryTimestamp}));
  await assertMain();
  const db = createDockStagingD1(api, {qualifyInserts: true});
  await withDockStagingFixture({
    db,
    verifiedDatabaseId,
    sessionSecret: randomBytes(32).toString("hex"),
    reportCleanup: true,
  }, async () => {});
  return {insertsVerified: 5, cleanup: "verified"};
}

export async function selectExistingDockOwner({db, verifiedDatabaseId}) {
  if (verifiedDatabaseId !== DATABASE_ID) throw new Error('Isolated Dock database required');
  const marker = await db.prepare('SELECT database_id, environment FROM dock_staging_identity WHERE id=1').bind().first();
  if (marker?.database_id !== DATABASE_ID || marker.environment !== 'dock-hosted-staging') {
    throw new Error('Dock staging database identity mismatch');
  }

  const owner = await db.prepare(`SELECT t.id AS tenantId, u.id AS userId, u.session_generation AS generation
    FROM tenants t
    JOIN memberships m ON m.tenant_id=t.id
    JOIN users u ON u.id=m.user_id
    JOIN app_state a ON a.tenant_id=t.id
    WHERE t.id GLOB 'dock-fixture-*-tenant'
      AND length(t.id)=52 AND substr(t.id,14,32) NOT GLOB '*[^0-9a-f]*'
      AND u.id=substr(t.id,1,45)||'-user' AND u.email=substr(t.id,1,45)||'@dock.invalid'
      AND u.onboarding_complete=1 AND m.role='owner' AND m.status='active'
      AND NOT EXISTS (SELECT 1 FROM sessions s WHERE (s.tenant_id=t.id OR s.user_id=u.id)
        AND datetime(s.expires_at)>datetime('now'))
      AND NOT EXISTS (SELECT 1 FROM memberships other WHERE other.tenant_id=t.id AND other.user_id<>u.id)
      AND NOT EXISTS (SELECT 1 FROM memberships other WHERE other.user_id=u.id AND other.tenant_id<>t.id)
      AND NOT EXISTS (SELECT 1 FROM ai_monthly_budget b WHERE b.tenant_id=t.id)
      AND NOT EXISTS (SELECT 1 FROM ai_budget_reservation r WHERE r.tenant_id=t.id)
      AND NOT EXISTS (SELECT 1 FROM ai_usage_journal j WHERE j.tenant_id=t.id)
    ORDER BY t.id LIMIT 1`).bind().first();
  if (!owner) throw new Error('No isolated synthetic Owner workspace is eligible for reuse');

  const {tenantId, userId, generation} = owner;
  const suffix = tenantId.slice(13, 45);
  if (!/^[a-f0-9]{32}$/.test(suffix) || tenantId !== 'dock-fixture-' + suffix + '-tenant' ||
      userId !== 'dock-fixture-' + suffix + '-user') throw new Error('Synthetic Owner identity mismatch');
  return {tenantId, userId, generation, suffix};
}

export async function withExistingDockOwner({db, verifiedDatabaseId, sessionSecret}, testFixture) {
  if (typeof sessionSecret !== 'string' || sessionSecret.length < 32) throw new Error('Staging session secret required');
  const {tenantId, userId, generation, suffix} = await selectExistingDockOwner({db, verifiedDatabaseId});
  const workspace = db.prepare('SELECT version, state_json, updated_at FROM app_state WHERE tenant_id=?').bind(tenantId);
  const before = await workspace.first();
  if (!before) throw new Error('Existing synthetic workspace could not be verified');
  const sessionToken = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  const tokenHash = createHmac('sha256', sessionSecret).update(sessionToken).digest('hex');
  const publicId = 'dock-reuse-' + randomBytes(16).toString('hex');
  try {
    const [insert] = await db.batch([db.prepare(`INSERT INTO sessions
      (token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,expires_at)
      VALUES (?,?,?,?,'owner',?,?,datetime('now','+10 minutes'))`)
      .bind(tokenHash, publicId, userId, tenantId, csrfToken, generation)]);
    if (insert.meta?.changes !== 1) throw new Error('Synthetic Owner session could not be verified');
    return await testFixture({suffix, tenantId, userId, sessionToken, csrfToken});
  } finally {
    await db.batch([db.prepare('DELETE FROM sessions WHERE token_hash=? AND public_id=? AND tenant_id=? AND user_id=?')
      .bind(tokenHash, publicId, tenantId, userId)]);
    const remaining = await db.prepare('SELECT count(*) AS n FROM sessions WHERE token_hash=? OR public_id=?')
      .bind(tokenHash, publicId).first();
    if (remaining?.n !== 0) throw new Error('Synthetic Owner session cleanup could not be verified');
    const after = await workspace.first();
    if (after?.version !== before.version || after.state_json !== before.state_json || after.updated_at !== before.updated_at) {
      throw new Error('Existing synthetic workspace state changed during the rehearsal');
    }
    console.log(JSON.stringify({phase: 'dock_existing_owner_session_cleanup_verified'}));
  }
}
