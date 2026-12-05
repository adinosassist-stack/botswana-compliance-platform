import assert from 'node:assert/strict';
import { seedManagerFixture, removeManagerFixture } from './manager-functional-d1-plan.mjs';
import { createManagerFixtures } from './manager-functional-fixtures.mjs';

const ACCOUNT = 'f585813fa376f7c71c7d4a79254168fa';
const DATABASE = '1a2fc702-2592-491c-9f55-80e032a56dd8';
const WORKER = 'bw-manager-invitations-functional-private-staging';
const ZONE = '5cf26ad83f8d5a5fb6ef97ce516b932b';
const HOST = 'manager-staging.thebedesk-test.win';
const ROLLBACK = '89f74c38-6b18-4fa1-947a-a3f9c1defd50';
const ROOT = `/accounts/${ACCOUNT}`;
const D1_PATH = `${ROOT}/d1/database/${DATABASE}`;

export class FixtureProviderError extends Error {
  constructor(check, status) {
    super("Protected fixture provider check failed");
    this.check = check;
    this.status = status;
  }
}

function isolatedTransport(token, fetcher) {
  assert.ok(typeof token === 'string' && token.length >= 24, 'Dedicated staging credential missing');

  async function call(check, path, body) {
    let response;
    try {
      response = await fetcher('https://api.cloudflare.com/client/v4' + path, {
      method: body ? 'POST' : 'GET',
      headers: {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new FixtureProviderError(check, "transport");
    }
    if (!response.ok) throw new FixtureProviderError(check, response.status);
    try {
      const reply = await response.json();
      if (reply.success === true) return reply;
    } catch {
      // The response body may contain sensitive provider details.
    }
    throw new FixtureProviderError(check, "invalid-response");
  }

  async function execute(body, expected) {
    const {result} = await call(body.batch ? 'fixture-batch' : 'fixture-read', D1_PATH + '/query', body);
    assert.ok(Array.isArray(result) && result.length === expected &&
      result.every(row => row.success === true), 'D1 fixture result unverified');
    return result;
  }

  function prepare(sql, params = []) {
    return {
      bind: (...bound) => prepare(sql, bound),
      async all() {
        const [result] = await execute({sql, params}, 1);
        return result;
      },
      async first() {
        const [result] = await execute({sql, params}, 1);
        return result.results?.[0];
      },
      statement: {sql, params},
    };
  }

  async function proveIsolated() {
    const script = ROOT + '/workers/scripts/' + WORKER;
    const [metadata, bookmark, deployments, subdomain, domains, routes, dns] = await Promise.all([
      call('database-metadata', D1_PATH), call('recovery-bookmark', D1_PATH + '/time_travel/bookmark'),
      call('worker-deployments', script + '/deployments'), call('worker-subdomain', script + '/subdomain'),
      call('worker-domains', ROOT + '/workers/domains'), call('zone-routes', '/zones/' + ZONE + '/workers/routes'),
      call('zone-dns', '/zones/' + ZONE + '/dns_records'),
    ]);
    const db = metadata.result;
    assert.equal(db.uuid, DATABASE);
    assert.equal(db.name, 'bw-manager-invitations-synthetic-staging');
    assert.equal(db.read_replication?.mode, 'disabled');
    assert.ok(typeof bookmark.result?.bookmark === 'string' && bookmark.result.bookmark.length >= 4,
      'D1 recovery bookmark missing');
    const current = deployments.result?.deployments?.[0];
    assert.deepEqual(current?.versions, [{version_id: ROLLBACK, percentage: 100}], 'Rollback Worker is not active');
    assert.equal(subdomain.result?.enabled, false);
    assert.equal(subdomain.result?.previews_enabled, false);
    for (const value of [domains, routes, dns]) {
      assert.ok(Array.isArray(value.result) && (value.result_info?.total_pages ?? 1) === 1,
        'Staging ingress inventory incomplete');
    }
    assert.equal(domains.result.length, 0);
    assert.equal(routes.result.length, 0);
    assert.ok(!dns.result.some(row => [HOST, '*.thebedesk-test.win'].includes(row.name)),
      'Staging DNS ingress remains');
  }

  return {
    proveIsolated,
    db: {prepare, batch: rows => execute({batch: rows.map(row => row.statement)}, rows.length)},
  };
}

// Invoke only after the protected caller has verified the exact owner and reviewer approvals.
export async function runProtectedManagerFixture({token, operation, fixture, ownerPassword, verifyAuthority, fetcher = fetch}) {
  assert.ok(operation === 'seed' || operation === 'cleanup', 'Unknown fixture operation');
  const client = isolatedTransport(token, fetcher);
  await client.proveIsolated();
  await verifyAuthority();
  if (operation === 'seed') {
    const {seed, ...identity} = createManagerFixtures(ownerPassword);
    await seedManagerFixture(client.db, {...identity, seed});
    return {fixture: identity, setup: 'verified'};
  }
  const evidence = await removeManagerFixture(client.db, fixture);
  return {fixture: fixture.owner, cleanup: 'verified', ...evidence};
}
