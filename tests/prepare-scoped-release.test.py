import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/prepare-scoped-release.py"
SPEC = importlib.util.spec_from_file_location("prepare_release", SCRIPT)
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


class ReceiptTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="release-prep-test-")
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        for file, content in {
            "package.json": '{"name":"fixture","packageManager":"npm@10.9.8"}',
            "package-lock.json": '{"name":"fixture","lockfileVersion":3,"packages":{}}',
            "sbom.cdx.json": '{"components":[]}', ".npmrc": "save-exact=true\n",
            ".nvmrc": "22.0.0\n", "cloudflare/wrangler.toml": 'name="fixture"\n',
            "src/app.js": "before\n",
        }.items():
            self.write(file, content)
        source = self.commit("base source")
        self.baseline = self.authority(745, source)
        self.write("src/app.js", "after\n")
        self.source = self.commit("candidate source")
        self.candidate = self.authority(746, self.source)

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args], stderr=subprocess.DEVNULL).decode().strip()

    def write(self, path, value):
        file = self.repo / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(value)

    def commit(self, title):
        self.git("add", "-A")
        self.git("commit", "-qm", title)
        return self.git("rev-parse", "HEAD")

    def authority(self, sequence, source):
        self.write(release.MANIFEST, json.dumps({"schema": 1, "release": "production",
                                                "sequence": sequence, "sourceSha": source}))
        return self.commit("manifest")

    def test_exact_candidate_receipt_derives_identity_scope_and_hashes(self):
        head = self.git("rev-parse", "HEAD")
        plan = release.receipt(self.repo, self.baseline, self.candidate)
        self.assertEqual(plan["candidate"]["source"], self.source)
        self.assertEqual(plan["candidate"]["sequence"], 746)
        self.assertEqual(plan["candidate"]["tree"], self.git("rev-parse", self.candidate+"^{tree}"))
        self.assertEqual(plan["baseline"]["sequence"], 745)
        self.assertEqual(plan["changedPaths"], [{"status":"M","path":"release/production.json"},
                                                 {"status":"M","path":"src/app.js"}])
        self.assertEqual(plan["sha256"]["package-lock.json"], release.sha256((self.repo/"package-lock.json").read_bytes()))
        self.assertEqual(plan["authority"], "READ_ONLY_NOT_QUALIFIED_NOT_AUTHORIZED")
        self.assertEqual(plan["audit"]["status"], "not_run")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_short_sha_and_wrong_release_number_fail(self):
        with self.assertRaises(ValueError):
            release.receipt(self.repo, self.baseline[:7], self.candidate)
        self.git("reset", "--hard", self.source)
        bad = self.authority(747, self.source)
        with self.assertRaisesRegex(ValueError, "exactly one"):
            release.receipt(self.repo, self.baseline, bad)

    def test_duplicate_manifest_key_is_rejected(self):
        self.git("reset", "--hard", self.source)
        self.write(release.MANIFEST, '{"schema":1,"release":"production","sequence":746,"sequence":746,"sourceSha":"'+self.source+'"}')
        bad = self.commit("duplicate manifest")
        with self.assertRaisesRegex(ValueError, "Duplicate JSON key"):
            release.receipt(self.repo, self.baseline, bad)

    def test_authority_must_be_manifest_only(self):
        self.git("reset", "--hard", self.source)
        self.write("src/app.js", "unreviewed extra")
        bad = self.authority(746, self.source)
        with self.assertRaisesRegex(ValueError, "manifest-only"):
            release.receipt(self.repo, self.baseline, bad)

    def test_wrong_source_sha_fails(self):
        self.git("reset", "--hard", self.source)
        bad = self.authority(746, self.baseline)
        with self.assertRaisesRegex(ValueError, "sole parent"):
            release.receipt(self.repo, self.baseline, bad)

    def test_scope_drift_and_duplicates_fail_closed(self):
        plan = release.receipt(self.repo, self.baseline, self.candidate)
        scope = plan["changedPaths"]
        self.assertEqual(release.receipt(self.repo, self.baseline, self.candidate,
                         expected_scope=list(reversed(scope)))["scopeComparison"], "matches_supplied_list")
        with self.assertRaisesRegex(ValueError, "differs"):
            release.receipt(self.repo, self.baseline, self.candidate, expected_scope=scope[:1])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            release.receipt(self.repo, self.baseline, self.candidate, expected_scope=scope + scope)

    def test_same_sequence_remediation_can_reuse_retained_baseline(self):
        self.write("package-lock.json", '{"lockfileVersion":3,"patched":true}')
        self.write("sbom.cdx.json", '{"components":[{"name":"patched"}]}')
        remed = self.commit("remediation")
        candidate = self.authority(746, remed)  # old candidate remains in ancestry
        plan = release.receipt(self.repo, self.baseline, candidate)
        self.assertEqual(plan["candidate"]["sequence"], 746)
        self.assertEqual(plan["candidate"]["source"], remed)
        self.assertIn({"status":"M","path":"package-lock.json"}, plan["changedPaths"])

    def test_unrelated_lineage_fails(self):
        self.git("checkout", "--orphan", "unrelated")
        self.git("rm", "-rf", "--cached", ".")
        unrelated = self.commit("independent source")
        candidate = self.authority(746, unrelated)
        with self.assertRaisesRegex(ValueError, "descend"):
            release.receipt(self.repo, self.baseline, candidate)

    def test_audit_uses_exact_temp_bytes_and_both_scopes_without_secrets(self):
        calls = []
        lock = (self.repo/"package-lock.json").read_bytes()
        def runner(cmd, **kw):
            calls.append(cmd)
            self.assertEqual((kw["cwd"]/"package-lock.json").read_bytes(), lock)
            self.assertNotEqual(kw["cwd"], self.repo)
            self.assertFalse({"GH_TOKEN", "NPM_TOKEN", "NODE_OPTIONS"} & set(kw["env"]))
            if cmd == ["npm","--version"]:
                return subprocess.CompletedProcess(cmd, 0, b"10.9.8\n", b"")
            self.assertIn("--package-lock-only", cmd)
            self.assertIn("--ignore-scripts", cmd)
            self.assertIn("--registry=https://registry.npmjs.org/", cmd)
            self.assertNotIn("fix", cmd)
            return subprocess.CompletedProcess(cmd, 0, report(), b"")
        result = release.early_registry_audit(self.repo, self.candidate, runner=runner)
        self.assertEqual(result["status"], "pass")
        self.assertEqual(result["lockSha256"], release.sha256(lock))
        self.assertIn("--include=dev", calls[1])
        self.assertIn("--omit=dev", calls[2])
        self.assertEqual(self.git("status","--porcelain"), "")

    def test_full_dev_finding_blocks_even_if_prod_clean(self):
        def runner(cmd, **kw):
            if cmd == ["npm","--version"]:
                return subprocess.CompletedProcess(cmd, 0, b"10.9.8\n", b"")
            dev = "--include=dev" in cmd
            return subprocess.CompletedProcess(cmd, int(dev), report(high=3) if dev else report(), b"")
        result = release.early_registry_audit(self.repo, self.candidate, runner=runner)
        self.assertEqual(result["status"], "blocked")
        self.assertEqual(result["checks"]["full"]["counts"]["high"], 3)
        self.assertEqual(result["checks"]["production"]["status"], "pass")

    def test_npm_version_mismatch_and_audit_mutation_fail(self):
        with self.assertRaisesRegex(ValueError, "pinned npm"):
            release.early_registry_audit(self.repo, self.candidate,
                   runner=lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, b"11.0.0\n", b""))
        def runner(cmd, **kw):
            if cmd == ["npm", "--version"]:
                return subprocess.CompletedProcess(cmd, 0, b"10.9.8\n", b"")
            (kw["cwd"]/"package-lock.json").write_text("tampered")
            return subprocess.CompletedProcess(cmd, 0, report(), b"")
        with self.assertRaisesRegex(ValueError, "unexpectedly changed"):
            release.early_registry_audit(self.repo, self.candidate, runner=runner)

    def test_generic_merge_lineage_stays_blocked(self):
        self.git("checkout", "-qb", "side", self.baseline)
        self.write("src/side.js", "side")
        side = self.commit("side")
        self.git("checkout", "--detach", self.source)
        self.git("merge", "--no-ff", "--no-edit", side)
        merged = self.git("rev-parse", "HEAD")
        candidate = self.authority(746, merged)
        with self.assertRaisesRegex(ValueError, "merge"):
            release.receipt(self.repo, self.baseline, candidate)

    def test_fake_profile_cannot_override_exact_candidate(self):
        with self.assertRaisesRegex(ValueError, "exact retained archive pair"):
            release.receipt(self.repo, self.baseline, self.candidate,
                            sealed_747_artifacts=self.repo)


def report(high=0):
    return json.dumps({"auditReportVersion": 2, "vulnerabilities": {"ws": {}} if high else {},
                      "metadata": {"vulnerabilities":{"info":0,"low":0,"moderate":0,
                                                     "high":high,"critical":0,"total":high}}}).encode()


class AuditTest(unittest.TestCase):
    def test_zero_report_requires_success_exit(self):
        self.assertEqual(release.audit_summary(report(), 0)["status"], "pass")
        self.assertEqual(release.audit_summary(report(), 1)["status"], "blocked")
        self.assertEqual(release.audit_summary(report(1), 0)["status"], "blocked")

    def test_missing_malformed_and_error_reports_are_unavailable(self):
        for raw in (b"", b"{}", b"not-json", b'{"error":"registry unavailable"}',
                    b'{"auditReportVersion":2,"vulnerabilities":{},"metadata":{"vulnerabilities":{"total":0}}}'):
            self.assertEqual(release.audit_summary(raw, 0)["status"], "unavailable")



class GitHubEvidenceTest(unittest.TestCase):
    def setUp(self):
        self.head = "a"*40
        self.plan = {"candidate":{"commit":self.head}}
        repo = {"full_name":release.GITHUB_REPO}
        self.pr = {"number":3450,"merged":True,"user":{"id":1},
                   "head":{"sha":self.head,"ref":"candidate/consolidated-launch-746","repo":repo},
                   "base":{"repo":repo}}
        self.reviews = [[{"id":5,"commit_id":self.head,"state":"APPROVED",
                          "submitted_at":"2026-01-01T00:00:00Z","user":{"login":"thusico","id":203964304}}]]
        self.runs = {"total_count":2,"workflow_runs":[
            {"id":12,"head_sha":self.head,"head_branch":self.pr["head"]["ref"],"event":"pull_request",
             "status":"completed","conclusion":"success","run_attempt":1,"path":".github/workflows/a.yml"},
            {"id":13,"head_sha":self.head,"head_branch":self.pr["head"]["ref"],"event":"pull_request",
             "status":"completed","conclusion":"success","run_attempt":2,"path":".github/workflows/b.yml"}]}
        self.artifact = {"id":7,"expired":False,"digest":"sha256:"+"b"*64,"workflow_run":{"id":77}}
        self.run = {"id":77,"head_sha":"c"*40,"status":"completed","conclusion":"success","run_attempt":1}

    def get(self,path,**kw):
        if path.endswith("/pulls/3450"):return self.pr
        if "/reviews?" in path:
            self.assertTrue(kw["paginated"])
            return self.reviews
        if "/actions/runs?" in path:
            self.assertIn("head_sha="+self.head,path)
            return self.runs
        if path.endswith("/actions/artifacts/7"):return self.artifact
        if path.endswith("/actions/runs/77"):return self.run
        self.fail("Unexpected endpoint "+path)

    def test_receipt_collects_exact_ci_and_review_but_never_authorizes(self):
        value=release.github_evidence(self.plan,3450,7,get=self.get)
        self.assertTrue(value["independentExactReviewObserved"])
        self.assertEqual(value["observedSuccessfulFirstAttemptRunIds"],[12])
        self.assertTrue(value["ciListComplete"])
        self.assertFalse(value["rollbackMetadata"]["archiveBytesAndBaselineProvenanceVerified"])
        self.assertEqual(value["judgment"],"READ_ONLY_METADATA_NOT_REQUIRED_GATE_QUALIFICATION")

    def test_dismissed_stale_or_wrong_reviewer_not_approved(self):
        self.reviews[0][0]["state"]="DISMISSED"
        self.assertFalse(release.github_evidence(self.plan,3450,get=self.get)["independentExactReviewObserved"])
        self.reviews[0][0]["state"]="APPROVED"
        self.reviews[0][0]["commit_id"]="b"*40
        self.assertFalse(release.github_evidence(self.plan,3450,get=self.get)["independentExactReviewObserved"])
        self.reviews[0][0]["commit_id"]=self.head
        self.reviews[0][0]["user"]["id"]=999
        self.assertFalse(release.github_evidence(self.plan,3450,get=self.get)["independentExactReviewObserved"])

    def test_stale_pr_and_truncated_run_list(self):
        self.runs["total_count"]=100
        self.assertFalse(release.github_evidence(self.plan,3450,get=self.get)["ciListComplete"])
        self.pr["head"]["sha"]="b"*40
        with self.assertRaisesRegex(ValueError,"exact candidate"):
            release.github_evidence(self.plan,3450,get=self.get)

    def test_stale_run_and_wrong_event_never_reported_as_exact_pass(self):
        self.runs["workflow_runs"][0]["head_sha"]="b"*40
        self.runs["workflow_runs"][1]["event"]="push"
        self.assertEqual(release.github_evidence(self.plan,3450,get=self.get)["observedSuccessfulFirstAttemptRunIds"],[])


class SealedProfileTest(unittest.TestCase):
    def setUp(self):
        self.profile = release.sealed_747_context()
        self.tmp = tempfile.TemporaryDirectory(prefix="thebe-sealed-profile-test-")
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def test_fixed_artifact_downloads_get_only_exact_ids(self):
        calls = []
        def runner(cmd, **kw):
            calls.append(cmd)
            kw["stdout"].write(b"fixture zip")
            return subprocess.CompletedProcess(cmd, 0)
        release.download_profile_archives(self.profile, self.dir, runner=runner)
        ids = [self.profile.BASELINE_ARTIFACT, self.profile.seal.ARTIFACT, self.profile.STORE_ARTIFACT]
        self.assertEqual(calls, [["gh","api","--method","GET",
                                 f"/repos/{release.GITHUB_REPO}/actions/artifacts/{i}/zip"] for i in ids])
        self.assertEqual({p.name for p in self.dir.iterdir()}, {f"{i}.zip" for i in ids})

    def test_fixed_profile_requires_all_exact_archive_files(self):
        self.assertFalse(any(self.dir.iterdir()))
        # Avoid loading large immutable repo fixtures in the unit test; actual
        # seal/rollback/prepared-store bytes exercise the real CLI separately.
        with patch.object(self.profile, "source_files", return_value={}), \
             patch.object(self.profile, "validate_source_pair", return_value={"added":38,"modified":32,"removed":0}), \
             patch.object(release, "sealed_747_context", return_value=self.profile):
            with self.assertRaisesRegex(ValueError, "Missing exact artifact"):
                release.sealed_747_evidence(self.dir, self.profile.BASELINE, self.profile.seal.CANDIDATE, self.dir)

    def test_archive_verifier_must_pass_before_profile_evidence_is_emitted(self):
        ids = [self.profile.BASELINE_ARTIFACT, self.profile.seal.ARTIFACT, self.profile.STORE_ARTIFACT]
        for i in ids:
            (self.dir/f"{i}.zip").write_bytes(b"tampered")
        with patch.object(self.profile, "source_files", return_value={}), \
             patch.object(self.profile, "validate_source_pair", return_value={}), \
             patch.object(release, "sealed_747_context", return_value=self.profile):
            with self.assertRaisesRegex(ValueError, "rollback outer digest mismatch"):
                release.sealed_747_evidence(self.dir, self.profile.BASELINE, self.profile.seal.CANDIDATE, self.dir)

    def test_sealed_artifact_metadata_checks_exact_digest_run_and_expiry(self):
        bindings = [{"artifact": 12, "run": 22, "digest": "sha256:"+"a"*64, "runHead":"b"*40}]
        plan={"sealedEvidence":{"artifactBindings":bindings}}
        artifact={"id":12,"expired":False,"digest":bindings[0]["digest"],"workflow_run":{"id":22}}
        run={"id":22,"head_sha":"b"*40,"status":"completed","conclusion":"success","run_attempt":1}
        def get(path):
            return artifact if path.endswith("/artifacts/12") else run
        self.assertEqual(release.refresh_sealed_metadata(plan,get=get)["status"],"matched")
        for attr,val in [("expired",True),("digest","wrong"),("workflow_run",{"id":99})]:
            saved=artifact[attr];artifact[attr]=val
            with self.assertRaisesRegex(ValueError,"drift or expiry"):
                release.refresh_sealed_metadata(plan,get=get)
            artifact[attr]=saved
        run["run_attempt"]=2
        with self.assertRaises(ValueError):
            release.refresh_sealed_metadata(plan,get=get)

    def test_live_identity_and_operator_report_never_authorize_deploy(self):
        plan = {"candidate":{"sequence":747}, "baseline":{"sequence":746,"source":"a"*40},
                "changedPaths":[{}], "scopeComparison":"review_required",
                "audit":{"status":"pass"}, "sealedEvidence":{"archivePairVerified":True,"historicalStoreReceiptVerified":True},
                "githubEvidence":{"independentExactReviewObserved":True,"observedSuccessfulFirstAttemptRunIds":[1,2]}}
        def run(cmd, **kwargs):
            return subprocess.CompletedProcess(cmd, 0, ('LIVE_RELEASE_MANIFEST '+json.dumps(
                {"matched":True,"sourceSha":"a"*40,"releaseSequence":746})+'\n').encode(),b"")
        plan["liveBaseline"] = release.verify_live_baseline(plan, runner=run)
        self.assertEqual(plan["liveBaseline"]["status"], "matched")
        summary = release.operator_summary(plan)
        self.assertEqual(summary["decision"], "HOLD_PROTECTED_OPERATIONAL_GATES")
        self.assertFalse(summary["productionAuthorization"])
        def bad(cmd, **kwargs):
            return subprocess.CompletedProcess(cmd, 0, b'LIVE_RELEASE_MANIFEST {"matched":true,"sourceSha":"wrong","releaseSequence":746}\n',b"")
        self.assertEqual(release.verify_live_baseline(plan, runner=bad)["status"],"blocked")



if __name__ == "__main__":
    unittest.main()
