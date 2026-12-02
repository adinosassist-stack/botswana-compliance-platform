import { createQuotationLogoStore } from "../../server/quotation-logo-d1-r2-store.mjs";

const DATABASE = "5373c42d-940f-4dcc-9f1e-32acebfd0f1b";
const BUCKET = "bw-company-logo-private-staging";
const logo = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJElEQVR4nGMwdgmlKWIYtWDUglELRi0YtWDUglELRi0YGhYAAPYaZB8EEv7RAAAAAElFTkSuQmCC";

function requireProof(condition, message) {
  if (!condition) throw new Error(message);
}

export async function verifyPrivateCompanyLogoStorage(env) {
  requireProof(
    env.APP_ENV === "staging" && env.LOGO_STAGING_D1_ID === DATABASE &&
    env.LOGO_STAGING_BUCKET === BUCKET && env.DB?.prepare && env.COMPANY_LOGOS?.list,
    "Company Logo staging is unqualified",
  );
  const db = env.DB;
  const bucket = env.COMPANY_LOGOS;
  const starting = await db.prepare(
    "SELECT (SELECT count(*) FROM tenants) AS tenants, " +
    "(SELECT count(*) FROM quotation_logo_assets) AS assets, " +
    "(SELECT count(*) FROM quotation_logo_settings) AS settings",
  ).first();
  requireProof(starting?.tenants === 0 && starting.assets === 0 && starting.settings === 0,
    "Company Logo staging fixture tables must be empty");

  const tenantId = "logo-test-" + crypto.randomUUID();
  const otherId = "logo-test-" + crypto.randomUUID();
  const prefix = "quotation-logos/" + tenantId + "/";
  const bytes = Uint8Array.from(atob(logo), character => character.charCodeAt(0));
  try {
    const tenants = await db.prepare("INSERT INTO tenants(id, name) VALUES (?, ?), (?, ?)")
      .bind(tenantId, "Synthetic Company Logo A", otherId, "Synthetic Company Logo B").run();
    requireProof(tenants.success === true && tenants.meta?.changes === 2,
      "Company Logo fixture creation unverified");
    const store = createQuotationLogoStore({ db, bucket });
    const { logoAssetId } = await store.writePrivateAsset({
      companyId: tenantId, mimeType: "image/png", bytes, width: 32, height: 24,
    });
    const layout = { xPercent: 5, yPercent: 5, widthPercent: 20 };
    await store.upsertCompanyLogoSettings({
      companyId: tenantId, settings: { companyId: tenantId, logoAssetId, layout },
    });

    const reopened = createQuotationLogoStore({ db, bucket });
    const settings = await reopened.getCompanyLogoSettings({ companyId: tenantId });
    const asset = await reopened.readPrivateAsset({ companyId: tenantId, logoAssetId });
    requireProof(settings?.logoAssetId === logoAssetId &&
      Object.keys(layout).every(key => settings.layout[key] === layout[key]),
    "Company Logo settings did not persist");
    requireProof(asset?.mimeType === "image/png" && asset.width === 32 && asset.height === 24 &&
      asset.bytes.length === bytes.length && bytes.every((value, index) => value === asset.bytes[index]),
    "Company Logo bytes did not persist");
    requireProof(await reopened.getCompanyLogoSettings({ companyId: otherId }) === null &&
      await reopened.readPrivateAsset({ companyId: otherId, logoAssetId }) === null,
    "Company Logo tenant scope differs");
  } finally {
    const objects = await bucket.list({ prefix, limit: 10 });
    requireProof(!objects.truncated && objects.objects.every(object => object.key.startsWith(prefix)),
      "Company Logo cleanup prefix unverified");
    for (const object of objects.objects) await bucket.delete(object.key);
    const statements = [
      db.prepare("DELETE FROM quotation_logo_settings WHERE tenant_id IN (?, ?)").bind(tenantId, otherId),
      db.prepare("DELETE FROM quotation_logo_assets WHERE tenant_id IN (?, ?)").bind(tenantId, otherId),
      db.prepare("DELETE FROM tenants WHERE id IN (?, ?)").bind(tenantId, otherId),
    ];
    const removed = await db.batch(statements);
    const remaining = await db.prepare(
      "SELECT (SELECT count(*) FROM tenants WHERE id IN (?, ?)) AS tenants, " +
      "(SELECT count(*) FROM quotation_logo_assets WHERE tenant_id IN (?, ?)) AS assets, " +
      "(SELECT count(*) FROM quotation_logo_settings WHERE tenant_id IN (?, ?)) AS settings",
    ).bind(tenantId, otherId, tenantId, otherId, tenantId, otherId).first();
    const remainingObjects = await bucket.list({ prefix, limit: 1 });
    requireProof(removed.length === 3 && removed.every(result => result.success === true) &&
      remaining?.tenants === 0 && remaining.assets === 0 && remaining.settings === 0 &&
      !remainingObjects.truncated && remainingObjects.objects.length === 0,
    "Company Logo cleanup unverified");
  }
  return { storage: "PASS", settingsReload: "PASS", tenantIsolation: "PASS", cleanup: "PASS" };
}
