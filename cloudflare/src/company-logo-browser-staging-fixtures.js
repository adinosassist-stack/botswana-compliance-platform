const databaseId = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const verifiedHash = /^pbkdf2\$100000\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/;

async function verifyDatabase(env) {
  if (env.APP_ENV !== "staging" || env.LOGO_STAGING_D1_ID !== databaseId || !env.DB) {
    throw new Error("Dedicated Company Logo staging database required");
  }
  const result = await env.DB.prepare("SELECT database_id FROM company_logo_browser_staging_identity").all();
  if (result.results?.length !== 1 || result.results[0].database_id !== databaseId) {
    throw new Error("Company Logo browser staging identity not verified");
  }
  return env.DB;
}

function verifyFixtures(fixtures) {
  if (!Array.isArray(fixtures) || fixtures.length !== 2 ||
      fixtures.some(fixture => !uuid.test(fixture?.tenantId ?? "") || !uuid.test(fixture?.userId ?? "")) ||
      new Set(fixtures.flatMap(fixture => [fixture.tenantId, fixture.userId])).size !== 4) {
    throw new Error("Two distinct synthetic Company Logo owners are required");
  }
}

async function verifyEmpty(db) {
  const row = await db.prepare(`SELECT
    (SELECT count(*) FROM tenants) + (SELECT count(*) FROM users) +
    (SELECT count(*) FROM memberships) + (SELECT count(*) FROM sessions) +
    (SELECT count(*) FROM quotation_logo_assets) + (SELECT count(*) FROM quotation_logo_settings)
    AS total`).first();
  if (row?.total !== 0) throw new Error("Company Logo browser staging database is not empty");
}

export async function seedCompanyLogoBrowserFixtures(env, fixtures) {
  verifyFixtures(fixtures);
  if (fixtures.some(fixture => !verifiedHash.test(fixture.passwordHash ?? ""))) {
    throw new Error("Password hashes compatible with first-party sign-in are required");
  }
  const db = await verifyDatabase(env);
  await verifyEmpty(db);
  await db.batch(fixtures.flatMap(({ tenantId, userId, passwordHash }, index) => [
    db.prepare("INSERT INTO tenants(id, name) VALUES (?, ?)")
      .bind(tenantId, "Synthetic Company Logo " + (index + 1)),
    db.prepare("INSERT INTO users(id, email, display_name, password_hash) VALUES (?, ?, ?, ?)")
      .bind(userId, "company-logo-" + userId + "@example.test", "Synthetic Company Logo Owner", passwordHash),
    db.prepare("INSERT INTO memberships(user_id, tenant_id, role, status) VALUES (?, ?, 'owner', 'active')")
      .bind(userId, tenantId),
  ]));
}

export async function removeCompanyLogoBrowserAuthFixtures(env, fixtures) {
  verifyFixtures(fixtures);
  const db = await verifyDatabase(env);
  // Logo rows and private R2 objects are cleaned by the acceptance harness first.
  // Foreign keys prevent the tenant deletion while logo rows still exist.
  await db.batch(fixtures.flatMap(({ tenantId, userId }) => [
    db.prepare("DELETE FROM sessions WHERE tenant_id = ? AND user_id = ?").bind(tenantId, userId),
    db.prepare("DELETE FROM memberships WHERE tenant_id = ? AND user_id = ?").bind(tenantId, userId),
    db.prepare("DELETE FROM users WHERE id = ? AND email = ?").bind(userId, "company-logo-" + userId + "@example.test"),
    db.prepare("DELETE FROM tenants WHERE id = ? AND name IN ('Synthetic Company Logo 1', 'Synthetic Company Logo 2')")
      .bind(tenantId),
  ]));
  await verifyEmpty(db);
}
