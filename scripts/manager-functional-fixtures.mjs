import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';

// The caller must use the dedicated disposable database and verify its empty baseline.
export function createManagerFixtures(ownerPassword) {
  if (typeof ownerPassword !== 'string' || !/^[a-f0-9]{48}$/.test(ownerPassword)) {
    throw new Error('Expected a private, one-use fixture password');
  }
  const tenant = randomUUID();
  const foreignTenant = randomUUID();
  const owner = randomUUID();
  const assigned = randomUUID();
  const foreignLocation = randomUUID();
  const ownerEmail = `manager-owner-${owner}@example.invalid`;
  const managerEmail = `manager-test-${owner}@example.invalid`;
  const salt = randomBytes(16);
  const iterations = 100_000;
  const digest = pbkdf2Sync(ownerPassword, salt, iterations, 32, 'sha256');
  const passwordHash = ['pbkdf2', iterations, salt.toString('base64'), digest.toString('base64')].join('$');

  return {
    owner, ownerEmail, managerEmail, tenant, foreignTenant, assigned, foreignLocation,
    seed: [
      {
        sql: 'INSERT INTO tenants(id,name) VALUES (?,?),(?,?)',
        params: [tenant, 'Synthetic Manager', foreignTenant, 'Separate synthetic tenant'],
      },
      {
        sql: 'INSERT INTO users(id,email,password_hash,onboarding_complete) VALUES (?,?,?,1)',
        params: [owner, ownerEmail, passwordHash],
      },
      {
        sql: "INSERT INTO memberships(tenant_id,user_id,role) VALUES (?,?,'owner')",
        params: [tenant, owner],
      },
      {
        sql: "INSERT INTO operating_locations(id,tenant_id,name,town) VALUES (?,?,'Gaborone','Gaborone'),(?,?,'Maun','Maun')",
        params: [assigned, tenant, foreignLocation, foreignTenant],
      },
    ],
  };
}

// Remove the run's tenant and user rows in dependency order. Shared rate-limit
// buckets are restored separately by the isolated test's recovery procedure.
export function managerFixtureCleanup(fixture) {
  const {tenant, foreignTenant, owner, ownerEmail, managerEmail} = fixture;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  if (![tenant, foreignTenant, owner].every(value => uuid.test(value))
      || new Set([tenant, foreignTenant, owner]).size !== 3
      || ownerEmail !== `manager-owner-${owner}@example.invalid`
      || managerEmail !== `manager-test-${owner}@example.invalid`) {
    throw new Error('Invalid synthetic fixture identity');
  }
  const tenantRows = [
    'daily_report_manager_reviews',
    'daily_employee_reports',
    'workspace_manager_access_requests',
    'workspace_manager_request_codes',
    'workspace_manager_location_grants',
    'workspace_manager_invites',
    'audit_events',
    'sessions',
    'memberships',
    'employees',
    'operating_locations',
  ];
  return [
    ...tenantRows.map(table => ({
      sql: `DELETE FROM ${table} WHERE tenant_id IN (?,?)`,
      params: [tenant, foreignTenant],
    })),
    {
      sql: 'DELETE FROM users WHERE (id = ? AND email = ?) OR email = ?',
      params: [owner, ownerEmail, managerEmail],
    },
    {sql: 'DELETE FROM tenants WHERE id IN (?,?)', params: [tenant, foreignTenant]},
  ];
}
