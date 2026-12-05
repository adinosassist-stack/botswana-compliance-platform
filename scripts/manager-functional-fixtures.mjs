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
    ownerEmail, managerEmail, tenant, foreignTenant, assigned, foreignLocation,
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
