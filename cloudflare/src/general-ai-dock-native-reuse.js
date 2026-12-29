import {createAccessProtectedGateway} from "../../server/quotation-commercial-staging-gateway.mjs";

// Only the temporary protected Dock workspace version mounts this fixed-purpose
// control. Never accept caller-selected SQL, tenant IDs or session credentials.
const databaseId = 'c63255cf-c589-4f6b-99c7-2d2e437566b5';
const origin = 'https://dock-staging.thebedesk.com';
export const NATIVE_REUSE_PATH = '/dock-staging/rehearsal-session';
const hex64 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const hex32 = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const tables = ['ai_usage_journal', 'ai_budget_reservation', 'ai_monthly_budget'];
const denied = (status = 404) => new Response(null, {status, headers: {'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
function scope(env) {
  const tenant = env?.DOCK_RESEARCH_FIXTURE_TENANT_ID;
  const user = env?.DOCK_RESEARCH_FIXTURE_USER_ID;
  const suffix = typeof tenant === 'string' ? tenant.slice(13,45) : '';
  const run = env?.DOCK_NATIVE_REUSE_RUN_ID;
  const hash = env?.DOCK_NATIVE_REUSE_SESSION_HASH;
  const csrf = env?.DOCK_NATIVE_REUSE_CSRF;
  const control = env?.DOCK_NATIVE_REUSE_CONTROL;
  const deadline = Number(env?.DOCK_NATIVE_REUSE_DEADLINE);
  if (env?.APP_ENV !== 'staging' || env.DOCK_NATIVE_REUSE_ENABLED !== 'true' ||
      env.DOCK_STAGING_WORKSPACE_ORIGIN !== origin || env.DOCK_STAGING_PROVIDER !== 'workers-ai' ||
      !hex32(suffix) || tenant !== 'dock-fixture-' + suffix + '-tenant' ||
      user !== 'dock-fixture-' + suffix + '-user' || !hex32(run) ||
      !hex64(hash) || !hex64(csrf) || !hex64(control) || new Set([hash,csrf,control]).size !== 3 ||
      !Number.isSafeInteger(deadline) || !env.DB?.prepare || !env.DB?.batch) return null;
  return {tenant,user,email:'dock-fixture-' + suffix + '@dock.invalid',publicId:'dock-reuse-' + run,hash,csrf,control,deadline};
}
const stmt = (db,sql,...args) => db.prepare(sql).bind(...args);
async function checkMarker(db) {
  const row = await stmt(db,"SELECT database_id,environment FROM dock_staging_identity WHERE id=1").first();
  if (row?.database_id !== databaseId || row.environment !== 'dock-hosted-staging') throw new Error('native_reuse_database_identity');
}
function exactSession() { return "token_hash=? AND public_id=? AND tenant_id=? AND user_id=? AND role='owner'"; }
function exactArgs(s) { return [s.hash,s.publicId,s.tenant,s.user]; }
async function verifiedBatch(db, statements) {
  const rows = await db.batch(statements);
  if (!Array.isArray(rows) || rows.length !== statements.length || rows.some(row => row?.success !== true)) throw new Error('native_reuse_batch_unverified');
  return rows;
}
// Source-only callable for offline tests; the HTTP handler below enforces Access
// and a distinct, ephemeral control credential before invoking it.
export async function mutateNativeDockReuse(env, action, now = Date.now()) {
  const s = scope(env);
  if (!s || !['create','cleanup'].includes(action)) throw new Error('native_reuse_scope');
  const db = env.DB;
  await checkMarker(db);
  if (action === 'create') {
    if (s.deadline < now + 30000 || s.deadline > now + 15*60*1000) throw new Error('native_reuse_expired');
    // Atomic native D1 batch. A fresh session can be inserted only for the
    // exact synthetic sole Owner with no active session or AI accounting rows.
    const createSession = stmt(db,`INSERT INTO sessions
      (token_hash,public_id,user_id,tenant_id,role,csrf_token,session_generation,expires_at)
      SELECT ?,?,u.id,t.id,'owner',?,u.session_generation,
             min(datetime('now','+10 minutes'),datetime(? / 1000,'unixepoch'))
      FROM tenants t JOIN memberships m ON m.tenant_id=t.id
      JOIN users u ON u.id=m.user_id JOIN app_state a ON a.tenant_id=t.id
      WHERE t.id=? AND u.id=? AND u.email=? AND u.onboarding_complete=1
        AND m.role='owner' AND m.status='active'
        AND NOT EXISTS (SELECT 1 FROM sessions x WHERE (x.tenant_id=t.id OR x.user_id=u.id)
          AND datetime(x.expires_at)>datetime('now'))
        AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.tenant_id=t.id AND x.user_id<>u.id)
        AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.user_id=u.id AND x.tenant_id<>t.id)
        AND NOT EXISTS (SELECT 1 FROM ai_monthly_budget x WHERE x.tenant_id=t.id)
        AND NOT EXISTS (SELECT 1 FROM ai_budget_reservation x WHERE x.tenant_id=t.id)
        AND NOT EXISTS (SELECT 1 FROM ai_usage_journal x WHERE x.tenant_id=t.id)`,
      s.hash,s.publicId,s.csrf,s.deadline,s.tenant,s.user,s.email);
    const createBudget = stmt(db,`INSERT INTO ai_monthly_budget(tenant_id,period,limit_micro_usd)
      SELECT ?,strftime('%Y-%m','now'),300000
      WHERE EXISTS (SELECT 1 FROM sessions WHERE ${exactSession()} AND expires_at>CURRENT_TIMESTAMP)
      AND NOT EXISTS (SELECT 1 FROM ai_monthly_budget WHERE tenant_id=?)
      AND NOT EXISTS (SELECT 1 FROM ai_budget_reservation WHERE tenant_id=?)
      AND NOT EXISTS (SELECT 1 FROM ai_usage_journal WHERE tenant_id=?)`,s.tenant,...exactArgs(s),s.tenant,s.tenant,s.tenant);
    const rows = await verifiedBatch(db,[createSession,createBudget]);
    if (rows.some(row => row.meta?.changes !== 1)) throw new Error('native_reuse_create_unverified');
  } else {
    // Only this run's exact session authorizes deleting its synthetic accounting
    // records. If another active session appears, fail closed rather than
    // clearing the workspace's accounting or deleting unrelated sessions.
    const guard = `EXISTS (SELECT 1 FROM sessions WHERE ${exactSession()})
      AND NOT EXISTS (SELECT 1 FROM sessions WHERE (tenant_id=? OR user_id=?) AND token_hash<>?
        AND datetime(expires_at)>datetime('now'))`;
    const guardedArgs = [...exactArgs(s),s.tenant,s.user,s.hash];
    const deletes = tables.map(table => stmt(db,`DELETE FROM ${table} WHERE tenant_id=? AND ${guard}`,s.tenant,...guardedArgs));
    deletes.push(stmt(db,`DELETE FROM sessions WHERE ${exactSession()} AND ${guard}
      AND NOT EXISTS (SELECT 1 FROM ai_monthly_budget WHERE tenant_id=?)
      AND NOT EXISTS (SELECT 1 FROM ai_budget_reservation WHERE tenant_id=?)
      AND NOT EXISTS (SELECT 1 FROM ai_usage_journal WHERE tenant_id=?)`,...exactArgs(s),...guardedArgs,s.tenant,s.tenant,s.tenant));
    await verifiedBatch(db,deletes);
    const session = await stmt(db,'SELECT count(*) AS n FROM sessions WHERE token_hash=? OR public_id=?',s.hash,s.publicId).first();
    if (session?.n !== 0) throw new Error('native_reuse_session_cleanup_unverified');
    for (const table of tables) {
      const row = await stmt(db,`SELECT count(*) AS n FROM ${table} WHERE tenant_id=?`,s.tenant).first();
      if (row?.n !== 0) throw new Error('native_reuse_accounting_cleanup_unverified');
    }
  }
  return {ok:true};
}
function matchesSecret(candidate, expected) {
  if (!hex64(candidate) || !hex64(expected)) return false;
  let difference = 0;
  for (let i=0;i<64;i++) difference |= candidate.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}
export async function handleNativeDockReuse(request,env) {
  const s = scope(env);
  const action = request.headers.get('x-dock-rehearsal-action');
  if (!s || request.method !== 'POST' || request.url !== origin + NATIVE_REUSE_PATH ||
      request.headers.get('origin') !== origin || request.body !== null ||
      !['create','cleanup'].includes(action) ||
      !matchesSecret(request.headers.get('x-dock-rehearsal-control'),s.control)) return denied();
  try {
    const gateway = createAccessProtectedGateway({
      workspaceOrigin:origin,teamOrigin:env.DOCK_STAGING_ACCESS_TEAM_ORIGIN,
      audience:env.DOCK_STAGING_ACCESS_AUD,
      forward:async () => {
        try { return Response.json(await mutateNativeDockReuse(env,action), {headers:{'cache-control':'private, no-store'}}); }
        catch { return denied(409); }
      }
    });
    return await gateway.fetch(request);
  } catch { return denied(); }
}
