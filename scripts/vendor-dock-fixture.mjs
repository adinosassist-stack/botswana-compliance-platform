import assert from 'node:assert/strict';
import {ACCOUNT, DATABASE_ID} from './run-dock-staging-fixture.mjs';
import {DATABASE, DATABASE_NAME} from './apply-vendor-pop-staging-schema.mjs';

// The Dock adapter owns the session. This adapter can only target the POP staging database.
export function vendorDockFixture(auth, api) {
  const {tenantId, userId} = auth;
  assert.match(tenantId, /^dock-fixture-[a-f0-9]{32}-tenant$/);
  assert.equal(userId, tenantId.replace(/-tenant$/, '-user'));
  const email = userId + '@dock.invalid';
  const locations = [tenantId + '-market', tenantId + '-stall'];
  const path = '/accounts/' + ACCOUNT + '/d1/database/' + DATABASE;
  const statement = (sql, ...params) => ({sql, params});
  async function batch(statements) {
    const {result} = await api('POST', path + '/query', {batch: statements});
    assert.ok(Array.isArray(result) && result.length === statements.length &&
      result.every(row => row.success === true), 'Vendor fixture batch unconfirmed');
    return result;
  }
  const tables = ['vendor_retail_lines', 'vendor_retail_events', 'vendor_retail_products'];
  async function checkAbsent() {
    const {result} = await api('GET', path);
    assert.equal(result.uuid, DATABASE);
    assert.equal(result.name, DATABASE_NAME);
    const counts = await batch([
      statement('SELECT count(*) n FROM tenants WHERE id=?', tenantId),
      statement('SELECT count(*) n FROM users WHERE id=? OR email=?', userId, email),
      statement('SELECT count(*) n FROM memberships WHERE tenant_id=? OR user_id=?', tenantId, userId),
      statement('SELECT count(*) n FROM operating_locations WHERE tenant_id=? OR id IN (?,?)', tenantId, ...locations),
      ...tables.map(table => statement('SELECT count(*) n FROM ' + table + ' WHERE tenant_id=?', tenantId)),
    ]);
    assert.ok(counts.every(row => row.results?.[0]?.n === 0), 'Vendor fixture scope is occupied');
  }
  const marker = 'Synthetic Vendor ' + tenantId;
  let started = false;
  return {
    tenantId, userId,
    async assertAbsent() {
      await auth.assertAbsent();
      await checkAbsent();
    },
    async create() {
      await checkAbsent();
      await auth.create();
      started = true;
      const rows = await batch([
        statement('INSERT INTO tenants(id,name) VALUES(?,?)', tenantId, marker),
        statement('INSERT INTO users(id,email) VALUES(?,?)', userId, email),
        statement("INSERT INTO memberships(tenant_id,user_id,role,status) VALUES(?,?,'owner','active')", tenantId, userId),
        ...locations.flatMap((id, index) => [
          statement('INSERT INTO operating_locations(id,tenant_id,name,active) VALUES(?,?,?,1)', id, tenantId, index ? 'Stall' : 'Market'),
          statement("INSERT INTO vendor_retail_products(tenant_id,location_id,sku,name,unit,unit_price_minor,available_milli,carrying_cost_minor) VALUES(?,?,'sample','Sample pack','pack',500,10000,2500)", tenantId, id),
        ]),
      ]);
      assert.ok(rows.every(row => row.meta?.changes === 1), 'Vendor fixture insert unverified');
    },
    revoke: () => auth.revoke(),
    async remove() {
      try {
        if (!started) return;
        const [ownership] = await batch([statement(
          'SELECT count(*) n FROM tenants WHERE id=? AND name=?', tenantId, marker)]);
        if (ownership.results?.[0]?.n !== 1) return;
        await batch([
          ...tables.map(table => statement('DELETE FROM ' + table + ' WHERE tenant_id=? AND location_id IN (?,?)', tenantId, ...locations)),
          statement('DELETE FROM operating_locations WHERE tenant_id=? AND id IN (?,?)', tenantId, ...locations),
          statement('DELETE FROM memberships WHERE tenant_id=? AND user_id=?', tenantId, userId),
          statement('DELETE FROM users WHERE id=? AND email=?', userId, email),
          statement('DELETE FROM tenants WHERE id=? AND name=?', tenantId, marker),
        ]);
      } finally {
        await auth.remove();
      }
    },
  };
}

export function verifyVendorBindings(role, bindings) {
  assert.ok(Array.isArray(bindings));
  assert.ok(['workspace', 'backend'].includes(role));
  const databases = bindings.filter(binding => binding.type === 'd1');
  assert.equal(databases.length, role === 'workspace' ? 1 : 2);
  assert.ok(databases.some(binding => binding.name === 'DB' && binding.id === DATABASE_ID));
  if (role === 'backend') {
    assert.ok(databases.some(binding => binding.name === 'VENDOR_DB' && binding.id === DATABASE));
  } else {
    assert.ok(bindings.some(binding => binding.type === 'service' &&
      binding.name === 'STAGING_AI' && binding.service === 'bw-dock-private-ai-staging'));
  }
}
