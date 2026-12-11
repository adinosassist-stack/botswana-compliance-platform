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
      throw new Error("Dock staging D1 " + operation + " " + table + " failed (HTTP " +
        diagnostic.status + "; " + diagnostic.reason + codes + ")");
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
