import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const SOURCE = Object.freeze({
  stagingBase: "058f0c1a4ee1d7ab2cb52f34eb3e4ca0819f8db3",
  originalBase: "cfc729c6c3ca1e8f9ccc37ef4b604a75392e2360",
  approvedMerge: "5c9f9375d2372270f873c63292144777452ae39a",
  expectedTree: "6d89ae1cedebe9217420ddcad69aa530db82640d"
});
export const PATHS = Object.freeze([
  "cloudflare/src/general-ai-model-provider.js",
  "cloudflare/src/owner-proactive-attention.js",
  "tests/general-ai-model-provider.test.mjs",
  "tests/owner-proactive-intelligence.test.mjs"
]);
const git = (args, cwd) => execFileSync("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
const gitText = (args, cwd) => git(args, cwd).toString("utf8").trim();
export function verifyDispatch({ expectedMain, githubSha, checkedOut }) {
  assert.match(expectedMain ?? "", /^[a-f0-9]{40}$/, "Invalid main commit");
  assert.equal(expectedMain, githubSha, "Stale main approval");
  assert.equal(checkedOut, githubSha, "Checkout does not match dispatch");
}
export function materialize({ repo, target, expectedMain, githubSha }) {
  const head = gitText(["rev-parse", "HEAD"], repo);
  verifyDispatch({ expectedMain, githubSha, checkedOut: head });
  for (const ancestor of [SOURCE.stagingBase, SOURCE.approvedMerge]) {
    git(["merge-base", "--is-ancestor", ancestor, head], repo);
  }
  assert.notEqual(realpathSync(repo), realpathSync(target));
  assert.equal(gitText(["rev-parse", "HEAD"], target), SOURCE.stagingBase);
  assert.equal(gitText(["status", "--porcelain", "--untracked-files=all"], target), "");
  for (const path of PATHS) {
    assert.equal(gitText(["rev-parse", SOURCE.stagingBase + ":" + path], repo),
      gitText(["rev-parse", SOURCE.originalBase + ":" + path], repo), "Base changed " + path);
    const before = join(target, path);
    assert.ok(statSync(before).isFile());
    assert.deepEqual(readFileSync(before), git(["show", SOURCE.stagingBase + ":" + path], repo));
    writeFileSync(before, git(["show", SOURCE.approvedMerge + ":" + path], repo));
  }
  git(["add", "--", ...PATHS], target);
  assert.deepEqual(gitText(["diff", "--cached", "--name-only", "-z"], target).split("\0").filter(Boolean), PATHS);
  assert.equal(gitText(["write-tree"], target), SOURCE.expectedTree, "Scoped staging tree does not match reviewed pin");
  git(["diff", "--cached", "--check"], target);
  return { dispatchSource: head, ...SOURCE, files: PATHS, stagingOnly: true, deploy: false, credentials: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.env.KIKI_STAGE_CHECKOUT;
  assert.ok(target, "A separate staging baseline checkout is required");
  const result = materialize({repo:process.cwd(),target,expectedMain:process.env.EXPECTED_MAIN_SHA,githubSha:process.env.GITHUB_SHA});
  console.log(JSON.stringify(result));
}
