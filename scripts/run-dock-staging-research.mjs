import {readFileSync} from 'node:fs';
import {ACCOUNT, verifyActivationReadiness} from './dock-provision-inert-resources.mjs';
import {createDockStagingD1, withDockStagingFixture} from './run-dock-staging-fixture.mjs';
import {checkDockStagingResearch} from './check-dock-staging-research.mjs';

const budgetTables = ["ai_usage_journal", "ai_budget_reservation", "ai_monthly_budget"];

async function prepareWorkersAiBudget({db, api, databaseId, assertMain, importBudgetSchema}) {
  const marker = await db.prepare("SELECT database_id,environment FROM dock_staging_identity WHERE id=1").bind().first();
  if (marker?.database_id !== databaseId || marker.environment !== "dock-hosted-staging") {
    throw new Error("Dock staging budget database marker did not match");
  }
  const sql = ["ai-budget-reservation", "ai-usage-journal"]
    .map(name => readFileSync(new URL("../docs/audits/" + name + "-private-staging.sql", import.meta.url), "utf8"))
    .join("\n");
  if (typeof importBudgetSchema !== "function") throw new Error("Dock staging SQL importer required");
  await assertMain();
  const recovery = await api("GET", "/accounts/" + ACCOUNT + "/d1/database/" + databaseId + "/time_travel/bookmark");
  if (!recovery.result?.bookmark) throw new Error("Dock staging budget recovery bookmark unavailable");
  console.log(JSON.stringify({phase: "dock_budget_pre_write", recoveryTimestamp: new Date().toISOString()}));
  await importBudgetSchema({databaseId, sql});
  const {objects} = await db.prepare(`SELECT count(*) AS objects FROM sqlite_master
    WHERE (type='table' AND name IN ('ai_monthly_budget','ai_budget_reservation','ai_usage_journal'))
       OR (type='trigger' AND name='ai_budget_reservation_guard' AND tbl_name='ai_budget_reservation')
       OR (type='index' AND name='ai_usage_journal_tenant_date' AND tbl_name='ai_usage_journal')`).bind().first() ?? {};
  if (objects !== 5) throw new Error("Dock Workers AI budget schema readback differs");
  console.log(JSON.stringify({phase: "dock_budget_schema_verified"}));
}

async function checkWorkersAiUsage(db, tenantId) {
  const evidence = await db.prepare(`SELECT
    (SELECT count(*) FROM ai_budget_reservation WHERE tenant_id=?) AS reservations,
    (SELECT count(*) FROM ai_usage_journal WHERE tenant_id=?
      AND provider='workers-ai' AND usage_known=1) AS usage`).bind(tenantId, tenantId).first();
  if (evidence?.reservations !== 3 || evidence?.usage !== 3) {
    throw new Error("Expected metered Workers AI usage for chat, draft, and revision");
  }
}

async function clearWorkersAiBudget(db, tenantId) {
  await db.batch(budgetTables.map(table => db.prepare("DELETE FROM " + table + " WHERE tenant_id=?").bind(tenantId)));
  for (const table of budgetTables) {
    const row = await db.prepare("SELECT count(*) AS count FROM " + table + " WHERE tenant_id=?").bind(tenantId).first();
    if (row?.count !== 0) throw new Error("Dock staging budget cleanup could not be verified");
  }
}

// The protected job supplies exact-main verification and the two Worker deployment operations.
export async function runDockStagingResearch({
  api, emails, expectedVersion, expectedBackendVersion, sessionSecret, accessToken, serviceAuth, assertMain,
  activate, restore, importBudgetSchema, fetchImpl, voice = false, workersAi = false,
}) {
  await assertMain();
  const readiness = {api, emails, expectedVersion, expectedBackendVersion, serviceTokenId: serviceAuth?.tokenId};
  const baseline = await verifyActivationReadiness(readiness);
  const db = createDockStagingD1(api);
  if (workersAi) await prepareWorkersAiBudget({db, api, databaseId: baseline.databaseId, assertMain, importBudgetSchema});
  if (voice) {
    const identity = await db.prepare('SELECT database_id,environment FROM dock_staging_identity WHERE id=1').bind().first();
    if (identity?.database_id !== baseline.databaseId || identity.environment !== 'dock-hosted-staging') {
      throw new Error('Dock staging voice database marker did not match');
    }
    await assertMain();
    const schema = readFileSync(new URL('../cloudflare/schema/dock-staging-voice-audit.sql', import.meta.url), 'utf8');
    await db.batch([db.prepare(schema).bind()]);
  }
  return withDockStagingFixture({
    db,
    verifiedDatabaseId: baseline.databaseId,
    sessionSecret,
  }, async fixture => {
    await assertMain();
    let evidence;
    try {
      if (workersAi) {
        await db.batch([db.prepare(`INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd)
          VALUES (?,strftime('%Y-%m','now'),300000)`).bind(fixture.tenantId)]);
      }
      await activate({suffix: fixture.suffix, rollbackVersions: baseline.rollbackVersions});
      evidence = await checkDockStagingResearch({accessToken, serviceAuth, fixture, fetchImpl, voice, workersAi});
      if (workersAi) await checkWorkersAiUsage(db, fixture.tenantId);
    } finally {
      try {
        await restore(baseline.rollbackVersions);
        const restored = await verifyActivationReadiness(readiness);
        if (restored.rollbackVersions.backend !== baseline.rollbackVersions.backend ||
            restored.rollbackVersions.workspace !== baseline.rollbackVersions.workspace) {
          throw new Error("Dock rollback versions could not be verified");
        }
      } finally {
        if (workersAi) await clearWorkersAiBudget(db, fixture.tenantId);
      }
    }
    return evidence;
  });
}
