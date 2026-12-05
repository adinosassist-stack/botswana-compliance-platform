import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FixtureProviderError, runProtectedManagerFixture } from './manager-functional-d1-transport.mjs';

const repository = 'adinosassist-stack/botswana-compliance-platform';
const workflow = '.github/workflows/manager-functional-fixture.yml';
const database = '1a2fc702-2592-491c-9f55-80e032a56dd8';
const candidate = '6b13a958-788a-478a-ba99-ea01d14a5a83';

let stage = "dispatch-context";

async function main(env) {
  const {OPERATION: operation, EXACT_MAIN: sha, OWNER_ID: owner, REVIEWER_ID: reviewer} = env;
  const fixtureText = env.FIXTURE_JSON || '';
  assert.ok(['seed', 'cleanup'].includes(operation));
  assert.match(sha ?? '', /^[a-f0-9]{40}$/);
  assert.match(owner ?? '', /^[1-9][0-9]*$/);
  assert.match(reviewer ?? '', /^[1-9][0-9]*$/);
  assert.notEqual(owner, reviewer);
  const expected = {
    GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_ACTOR: 'adinosassist-stack',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: repository + '/' + workflow + '@refs/heads/main', GITHUB_SHA: sha,
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(env[key], value);
  assert.ok(operation === 'cleanup' ? fixtureText.length <= 2048 && fixtureText.length > 0 : !fixtureText);
  const fixture = fixtureText ? JSON.parse(fixtureText) : undefined;
  const scope = operation === 'seed' ? 'EMPTY_DATABASE_SEED_ONLY' :
    'FIXTURE_SHA256 ' + createHash('sha256').update(fixtureText).digest('hex');
  const action = `APPROVE_MANAGER_FUNCTIONAL_FIXTURE_${operation.toUpperCase()}_ONLY`;
  const required = [sha, database, candidate, scope, 'NO_PUBLIC_INGRESS_OR_PRODUCTION_CHANGES'];

  async function github(path) {
    const result = await fetch('https://api.github.com/repos/' + repository + path, {
      headers: {Authorization: 'Bearer ' + env.GH_TOKEN, Accept: 'application/vnd.github+json'},
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    assert.ok(result.ok);
    return result.json();
  }

  async function verifyAuthority() {
    const [mainRef, ownerComment, reviewerComment] = await Promise.all([
      github('/branches/main'), github('/issues/comments/' + owner), github('/issues/comments/' + reviewer),
    ]);
    assert.equal(mainRef.commit?.sha, sha);
    for (const [comment, login] of [[ownerComment, 'adinosassist-stack'], [reviewerComment, 'thusico']]) {
      assert.equal(comment.user?.login, login);
      assert.equal(comment.issue_url, 'https://api.github.com/repos/' + repository + '/issues/2599');
      const body = comment.body || '';
      assert.equal(body.split(/\r?\n/)[0], action);
      assert.ok(required.every(value => body.includes(value)) && !/REQUEST CHANGES/i.test(body));
    }
  }

  stage = "approval-and-main";
  await verifyAuthority();
  stage = "fixture-password-format";
  if (operation === "seed") assert.match(env.MANAGER_HOSTED_FIXTURE_PASSWORD ?? "", /^[a-f0-9]{48}$/);
  stage = "isolated-fixture-operation";
  const result = await runProtectedManagerFixture({
    token: env.MANAGER_REVIEW_SCHEMA_D1_TOKEN, operation, fixture,
    ownerPassword: env.MANAGER_HOSTED_FIXTURE_PASSWORD, verifyAuthority,
  });
  // The result contains only synthetic fixture identity and safe counts.
  console.log(JSON.stringify(result));
}

try {
  await main(process.env);
} catch (error) {
  const evidence = {status: "denied-or-uncertain", stage};
  if (error instanceof FixtureProviderError) {
    evidence.check = error.check;
    evidence.providerStatus = error.status;
  }
  console.error(JSON.stringify(evidence));
  process.exitCode = 1;
}
