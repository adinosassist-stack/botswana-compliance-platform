import {readFileSync} from 'node:fs';
import {createHmac,randomBytes} from 'node:crypto';
import {ACCOUNT, verifyActivationReadiness} from './dock-provision-inert-resources.mjs';
import {createDockStagingD1, withDockStagingFixture, selectExistingDockOwner} from './run-dock-staging-fixture.mjs';
import {checkDockStagingResearch} from './check-dock-staging-research.mjs';

const budgetTables = ["ai_usage_journal", "ai_budget_reservation", "ai_monthly_budget"];

// Wrangler captures Cloudflare's response. Emit only derived categories and numeric codes.
export function describeDockBudgetImportError(error) {
  const output = [error?.stdout, error?.stderr].map(part => String(part ?? "")).join("\n");
  const codes = [...new Set([...output.matchAll(/\[code:\s*(\d{1,7})\]/gi)].map(match => match[1]))].slice(0, 5);
  const status = output.match(/(?:HTTP(?: status)?|status code)\s*[:=]?\s*(401|403|404|429|5\d\d)\b/i)?.[1];
  let reason = "unclassified";
  if (error?.code === "ETIMEDOUT") reason = "timeout";
  else if (status === "401" || status === "403" || codes.includes("10000") ||
           /authentication error|unauthorized|permission denied|not authorized/i.test(output)) reason = "authorization";
  else if (/SQLITE_ERROR|syntax error|incomplete input/i.test(output)) reason = "sql";
  else if (/upload|presigned/i.test(output)) reason = "upload";
  else if (/configuration file|unknown argument|invalid configuration/i.test(output)) reason = "configuration";
  return "Dock Workers AI staging SQL file import failed (" +
    [reason, status && "HTTP " + status, codes.length && "Cloudflare " + codes.join(",")].filter(Boolean).join("; ") + ")";
}

export async function prepareWorkersAiBudget({db, api, databaseId, assertMain, importBudgetSchema}) {
  const marker = await db.prepare("SELECT database_id,environment FROM dock_staging_identity WHERE id=1").bind().first();
  if (marker?.database_id !== databaseId || marker.environment !== "dock-hosted-staging") {
    throw new Error("Dock staging budget database marker did not match");
  }
  const countSchemaObjects = async () => (await db.prepare(`SELECT count(*) AS objects FROM sqlite_master
    WHERE (type='table' AND name IN ('ai_monthly_budget','ai_budget_reservation','ai_usage_journal'))
       OR (type='trigger' AND name='ai_budget_reservation_guard' AND tbl_name='ai_budget_reservation')
       OR (type='index' AND name='ai_usage_journal_tenant_date' AND tbl_name='ai_usage_journal')`).bind().first())?.objects;
  const before = await countSchemaObjects();
  if (before === 5) {
    console.log(JSON.stringify({phase: "dock_budget_schema_verified", source: "existing"}));
    return;
  }
  if (before !== 0) throw new Error("Partial Dock Workers AI budget schema requires inspection");
  const sql = ["ai-budget-reservation", "ai-usage-journal"]
    .map(name => readFileSync(new URL("../docs/audits/" + name + "-private-staging.sql", import.meta.url), "utf8"))
    .join("\n");
  if (typeof importBudgetSchema !== "function") throw new Error("Dock staging SQL importer required");
  await assertMain();
  const recovery = await api("GET", "/accounts/" + ACCOUNT + "/d1/database/" + databaseId + "/time_travel/bookmark");
  if (!recovery.result?.bookmark) throw new Error("Dock staging budget recovery bookmark unavailable");
  console.log(JSON.stringify({phase: "dock_budget_pre_write", recoveryTimestamp: new Date().toISOString()}));
  await importBudgetSchema({databaseId, sql});
  if (await countSchemaObjects() !== 5) throw new Error("Dock Workers AI budget schema readback differs");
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

// Native reuse avoids external REST INSERTs for both the session and budget.
export async function runNativeDockReuse({db, baseline, readiness, assertMain, activate, restore,
  sessionSecret, accessToken, serviceAuth, fetchImpl = fetch}) {
  if (!/^[a-f0-9]{64}$/.test(baseline.accessAudience ?? '')) throw new Error('Native reuse Access audience unverified');
  const owner = await selectExistingDockOwner({db,verifiedDatabaseId:baseline.databaseId});
  const workspace = db.prepare('SELECT version,state_json,updated_at FROM app_state WHERE tenant_id=?').bind(owner.tenantId);
  const before = await workspace.first();
  if (!before) throw new Error('Existing synthetic workspace unverified');
  const sessionToken = randomBytes(32).toString('hex');
  const nativeReuse = {
    runId:randomBytes(16).toString('hex'),deadline:Date.now()+12*60*1000,
    control:randomBytes(32).toString('hex'),csrf:randomBytes(32).toString('hex'),
    hash:createHmac('sha256',sessionSecret).update(sessionToken).digest('hex'),
  };
  const fixture = {...owner,sessionToken,csrfToken:nativeReuse.csrf};
  const accessHeaders = serviceAuth ? {
    'CF-Access-Client-Id':serviceAuth.clientId,'CF-Access-Client-Secret':serviceAuth.clientSecret,
  } : {cookie:'CF_Authorization='+accessToken};
  const origin = 'https://dock-staging.thebedesk.com';
  async function control(action) {
    const response = await fetchImpl(origin+'/dock-staging/rehearsal-session',{
      method:'POST',headers:{...accessHeaders,origin,'x-dock-rehearsal-action':action,
        'x-dock-rehearsal-control':nativeReuse.control},redirect:'manual',signal:AbortSignal.timeout(30000),
    });
    if (response.status !== 200 || (await response.json()).ok !== true) {
      throw new Error('Native Dock '+action+' failed (HTTP '+response.status+')');
    }
  }
  let activated = false;
  try {
    await assertMain();
    await activate({suffix:owner.suffix,rollbackVersions:baseline.rollbackVersions,
      accessAudience:baseline.accessAudience,nativeReuse});
    activated = true;
    await assertMain();
    await control('create');
    console.log(JSON.stringify({phase:'dock_native_session_budget_created'}));
    const evidence = await checkDockStagingResearch({accessToken,serviceAuth,fixture,fetchImpl,workersAi:true});
    await checkWorkersAiUsage(db,owner.tenantId);
    return evidence;
  } finally {
    try {
      // Stop the provider before clearing temporary accounting. Keep only the
      // private workspace control available for its exact cleanup operation.
      await restore(baseline.rollbackVersions,['backend']);
      if (activated) await control('cleanup');
    } finally {
      await restore(baseline.rollbackVersions);
      const restored = await verifyActivationReadiness(readiness);
      if (restored.rollbackVersions.backend !== baseline.rollbackVersions.backend ||
          restored.rollbackVersions.workspace !== baseline.rollbackVersions.workspace) throw new Error('Dock native rollback unverified');
      const session = await db.prepare('SELECT count(*) AS n FROM sessions WHERE token_hash=? OR public_id=?')
        .bind(nativeReuse.hash,'dock-reuse-'+nativeReuse.runId).first();
      if (session?.n !== 0) throw new Error('Native Dock session cleanup unverified; isolated recovery required');
      for (const table of budgetTables) {
        const row = await db.prepare('SELECT count(*) AS n FROM '+table+' WHERE tenant_id=?').bind(owner.tenantId).first();
        if (row?.n !== 0) throw new Error('Native Dock accounting cleanup unverified; isolated recovery required');
      }
      const after = await workspace.first();
      if (after?.version !== before.version || after.state_json !== before.state_json ||
          after.updated_at !== before.updated_at) throw new Error('Native Dock synthetic workspace changed');
      console.log(JSON.stringify({phase:'dock_native_reuse_cleanup_and_rollback_verified'}));
    }
  }
}

// The protected job supplies exact-main verification and the two Worker deployment operations.
export async function runDockStagingResearch({
  api, emails, expectedVersion, expectedBackendVersion, sessionSecret, accessToken, serviceAuth, assertMain,
  activate, restore, importBudgetSchema, fetchImpl, voice = false, workersAi = false, reuseSyntheticOwner = false, chatOnly = false,
}) {
  await assertMain();
  const readiness = {api, emails, expectedVersion, expectedBackendVersion, serviceTokenId: serviceAuth?.tokenId,
    includeAccessAudience:reuseSyntheticOwner};
  const baseline = await verifyActivationReadiness(readiness);
  const db = createDockStagingD1(api);
  if (reuseSyntheticOwner && (!workersAi || voice)) throw new Error("Workers AI reuse requires voice disabled");
  if (workersAi) {
    await prepareWorkersAiBudget({
      db, api, databaseId: baseline.databaseId, assertMain,
      importBudgetSchema: reuseSyntheticOwner ? undefined : importBudgetSchema,
    });
  }
  if (reuseSyntheticOwner) {
    const recovery = await api("GET", "/accounts/" + ACCOUNT + "/d1/database/" + baseline.databaseId + "/time_travel/bookmark");
    if (!recovery.result?.bookmark) throw new Error("Dock staging recovery bookmark unavailable");
    console.log(JSON.stringify({phase: "dock_existing_owner_recovery_verified", recoveryTimestamp: new Date().toISOString()}));
    await assertMain();
    return runNativeDockReuse({db,baseline,readiness,assertMain,activate,restore,sessionSecret,accessToken,serviceAuth,fetchImpl});
  }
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
      evidence = await checkDockStagingResearch({accessToken, serviceAuth, fixture, fetchImpl, voice, workersAi, chatOnly});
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
