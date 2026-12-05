import assert from 'node:assert/strict';
import { managerFixtureCleanup } from './manager-functional-fixtures.mjs';

export const FIXTURE_TABLES = Object.freeze([
  'tenants', 'users', 'memberships', 'operating_locations', 'sessions',
  'workspace_manager_invites', 'workspace_manager_location_grants',
  'workspace_manager_access_requests', 'workspace_manager_request_codes',
  'daily_employee_reports', 'daily_report_manager_reviews', 'employees',
  'audit_events', 'auth_rate_limits',
]);

const COUNT = 'SELECT ' + FIXTURE_TABLES
  .map(table => `(SELECT COUNT(*) FROM ${table}) AS ${table}`).join(', ');

async function readCounts(db) {
  const counts = await db.prepare(COUNT).first();
  assert.ok(counts && FIXTURE_TABLES.every(table => Number.isSafeInteger(counts[table])),
    'Synthetic database counts could not be verified');
  return counts;
}

function verifyZero(counts) {
  assert.ok(FIXTURE_TABLES.every(table => counts[table] === 0), 'Synthetic database is not empty');
}

function commands(db, statements) {
  return statements.map(({ sql, params }) => db.prepare(sql).bind(...params));
}

export async function seedManagerFixture(db, fixture) {
  verifyZero(await readCounts(db));
  const output = await db.batch(commands(db, fixture.seed));
  assert.ok(output.length === fixture.seed.length && output.every(result => result.success === true),
    'Synthetic fixture write could not be verified');
  const counts = await readCounts(db);
  const expected = { tenants: 2, users: 1, memberships: 1, operating_locations: 2 };
  assert.ok(FIXTURE_TABLES.every(table => counts[table] === (expected[table] ?? 0)),
    'Synthetic fixture does not match the expected baseline');
}

export async function removeManagerFixture(db, fixture) {
  const statements = managerFixtureCleanup(fixture);
  const output = await db.batch(commands(db, statements));
  assert.ok(output.length === statements.length && output.every(result => result.success === true),
    'Synthetic fixture cleanup could not be verified');
  const counts = await readCounts(db);
  assert.ok(FIXTURE_TABLES.every(table => table === 'auth_rate_limits' || counts[table] === 0),
    'Unexpected application rows remain after synthetic fixture cleanup');
  const violations = await db.prepare('PRAGMA foreign_key_check').all();
  assert.deepEqual(violations.results, [], 'Unexpected foreign-key violations after fixture cleanup');
  // Rate-limit state is shared across authentication paths. The hosted caller
  // must prove recovery separately before reporting a zero-row baseline.
  return { rateLimitRows: counts.auth_rate_limits };
}
