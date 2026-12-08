"""Offline tests for the temporary Access probe and teardown sequence."""
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import manager_private_ingress_test as runner



class FixtureSeedTests(unittest.TestCase):
    def test_pinned_seed_attempt_and_live_fixture_baseline(self):
        fixture = runner.FUNCTIONAL_FIXTURE
        client = Mock()
        client.request.return_value = [{"success": True, "results": [{"id": fixture}]}]
        receipt = {
            "conclusion": "success", "status": "completed", "head_sha": runner.FUNCTIONAL_SEED_SHA,
            "run_attempt": 3, "event": "workflow_dispatch", "actor": {"login": "adinosassist-stack"},
            "path": ".github/workflows/manager-functional-fixture.yml",
        }
        with patch.object(runner.deploy, "github_get", return_value=receipt) as github:
            runner.verify_fixture_seed(client, "token", runner.FUNCTIONAL_SEED_RUN, fixture)
            github.assert_called_once_with("token", f"/actions/runs/{runner.FUNCTIONAL_SEED_RUN}/attempts/3")
            with self.assertRaisesRegex(ValueError, "Unexpected protected fixture"):
                runner.verify_fixture_seed(client, "token", runner.FUNCTIONAL_SEED_RUN, "wrong-fixture")
            receipt["head_sha"] = "wrong-sha"
            with self.assertRaisesRegex(ValueError, "seed run could not be verified"):
                runner.verify_fixture_seed(client, "token", runner.FUNCTIONAL_SEED_RUN, fixture)
            receipt["head_sha"] = runner.FUNCTIONAL_SEED_SHA
            client.request.return_value = [{"success": True, "results": []}]
            with self.assertRaisesRegex(ValueError, "empty-session baseline"):
                runner.verify_fixture_seed(client, "token", runner.FUNCTIONAL_SEED_RUN, fixture)


class Remote:
    def __init__(self):
        self.version = runner.checks.ROLLBACK_VERSION
        self.domains = []
        self.writes = []
        self.mapping_id = "e" * 32

    def request(self, method, path, body=None):
        if method == "GET":
            return {
                runner.DOMAINS: self.domains,
                runner.DNS: [],
                runner.ROUTES: [],
                runner.SUBDOMAIN: {"enabled": False, "previews_enabled": False},
                runner.deploy.DEPLOY_PATH: [{"versions": [{"version_id": self.version, "percentage": 100}]}],
            }[path]
        self.writes.append((method, path))
        if method == "POST":
            assert not self.domains
            self.version = body["versions"][0]["version_id"]
        elif method == "PUT":
            assert self.version == runner.checks.PROBE_VERSION
            self.domains = [{**body, "id": self.mapping_id}]
            return self.domains[0]
        elif method == "DELETE":
            assert path == runner.DOMAINS + "/" + self.mapping_id
            self.domains = []


class IngressTests(unittest.TestCase):
    def test_seven_paths_run_only_after_probe_deployment_and_attachment(self):
        remote = Remote()
        observed = []

        def check(path):
            self.assertEqual(remote.version, runner.checks.PROBE_VERSION)
            self.assertEqual(len(remote.domains), 1)
            observed.append(path)

        with patch.object(runner, "preflight"):
            result = runner.run(remote, lambda: None, check, check_dns=lambda _: None)
        self.assertEqual(tuple(observed), runner.PATHS)
        self.assertTrue(result["hostname_removed"])
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)
        self.assertEqual([x[0] for x in remote.writes], ["POST", "PUT", "DELETE", "POST"])

    def test_probe_error_still_removes_mapping_before_restoring(self):
        remote = Remote()
        with patch.object(runner, "preflight"):
            with self.assertRaisesRegex(ValueError, "validation failed"):
                runner.run(remote, lambda: None, self.reject_path, check_dns=lambda _: None)
        self.assertEqual([x[0] for x in remote.writes], ["POST", "PUT", "DELETE", "POST"])

    def test_dns_failure_still_tears_down_without_http_probe(self):
        remote = Remote()
        def fail_dns(client):
            self.assertEqual(client.version, runner.checks.PROBE_VERSION)
            self.assertEqual(len(client.domains), 1)
            raise ValueError("DNS readiness not verified")
        with patch.object(runner, "preflight"), patch.object(runner, "check_anonymous") as http:
            with self.assertRaisesRegex(ValueError, "DNS readiness"):
                runner.run(remote, lambda: None, http, check_dns=fail_dns)
            http.assert_not_called()
        self.assertEqual([x[0] for x in remote.writes], ["POST", "PUT", "DELETE", "POST"])
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)

    def test_teardown_waits_for_restored_version_without_republishing(self):
        remote = Remote()
        remote.version = runner.checks.PROBE_VERSION
        remote.domains = [{**runner.DOMAIN, "id": remote.mapping_id}]
        with patch.object(runner, "active_version", side_effect=[
            runner.checks.PROBE_VERSION, runner.checks.PROBE_VERSION, runner.checks.ROLLBACK_VERSION
        ]), patch.object(runner.time, "sleep") as wait:
            runner.teardown(remote, True, True)
        wait.assert_called_once_with(3)
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)
        self.assertEqual(remote.domains, [])
        self.assertEqual([method for method, _ in remote.writes], ["DELETE", "POST"])

    def test_teardown_restores_functional_candidate_only_after_removing_mapping(self):
        remote = Remote()
        candidate = "26bf9f26-2c0c-47aa-8388-0ed125e9cc86"
        remote.version = candidate
        remote.domains = [{**runner.DOMAIN, "id": remote.mapping_id}]
        runner.teardown(remote, True, True, expected_domain=remote.mapping_id,
                        temporary_versions={runner.checks.PROBE_VERSION, candidate})
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)
        self.assertEqual([method for method, _ in remote.writes], ["DELETE", "POST"])

    def test_functional_probe_sequence_and_cleanup_when_acceptance_fails(self):
        self.assert_functional_cleanup(raises=True)

    def test_functional_rollback_runs_when_acceptance_evidence_is_incomplete(self):
        self.assert_functional_cleanup(raises=False)

    def assert_functional_cleanup(self, *, raises):
        from manager_private_functional_preflight import CANDIDATE

        class FunctionalRemote(Remote):
            def request(self, method, path, body=None):
                if method == "GET" and path == runner.functional_version_path():
                    return {"id": CANDIDATE}
                if method == "POST" and body == runner.deployment_payload(CANDIDATE):
                    assert self.version == runner.checks.PROBE_VERSION and self.domains
                    self.writes.append((method, path))
                    self.version = CANDIDATE
                    return
                return super().request(method, path, body)

        remote = FunctionalRemote()
        observed = []

        def observe(path):
            observed.append((remote.version, path))

        def fail_acceptance():
            self.assertEqual(remote.version, CANDIDATE)
            if raises:
                raise runner.WitnessDeadlineExceeded("Synthetic acceptance failed")
            return {"manager_login": True}

        with patch.object(runner, "preflight"), patch(
            "manager_private_functional_preflight.verify_candidate"
        ), patch("builtins.print") as report:
            message = "Synthetic acceptance failed" if raises else "acceptance evidence incomplete"
            with self.assertRaisesRegex(ValueError, message):
                runner.run_functional(remote, lambda: None, lambda: None, fail_acceptance,
                                      check_path=observe, check_dns=lambda _: None)
        if raises:
            report.assert_any_call("ingress: functional witness deadline elapsed without both receipts", flush=True)
        report.assert_any_call("ingress: functional teardown verified", flush=True)
        self.assertEqual(observed, [
            (version, path)
            for version in (runner.checks.PROBE_VERSION, CANDIDATE)
            for path in runner.PATHS
        ])
        self.assertEqual([method for method, _ in remote.writes], ["POST", "PUT", "POST", "DELETE", "POST"])
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)
        self.assertFalse(remote.domains)

    def test_hosted_receipt_pins_run_attempt_candidate_and_fixture(self):
        from manager_private_functional_preflight import CANDIDATE

        fixture = "6b13a958-788a-478a-ba99-ea01d14a5a84"
        with patch.object(runner, "wait_for_witnesses") as witnesses:
            result = runner.wait_functional_evidence("test-read-token", "b" * 40, "123", "2",
                                                     lambda: None, fixture)
        receipt = witnesses.call_args.args[-1].splitlines()
        self.assertEqual(receipt[0], f"MANAGER_HOSTED_ACCEPTANCE_WITNESSED 123/2 {'b' * 40}")
        self.assertEqual(receipt[1], f"CANDIDATE {CANDIDATE}")
        self.assertEqual(receipt[2], f"FIXTURE {fixture}")
        self.assertEqual(set(receipt[3:]), runner.FUNCTIONAL_CHECKS)
        self.assertTrue(all(result.values()))

    def test_functional_fixture_query_accepts_only_exact_fixed_read(self):
        fixture = "6b13a958-788a-478a-ba99-ea01d14a5a84"
        body = runner.fixture_query(fixture)
        reply = {"success": True, "result": [{"success": True, "results": [{"id": fixture}]}]}
        client = runner.Cloudflare("synthetic-test-token-not-real", functional=True)
        with patch.object(runner, "read_response", return_value=reply) as send:
            self.assertEqual(client.request("POST", runner.FIXTURE_D1_QUERY, body), reply["result"])
            with self.assertRaisesRegex(ValueError, "operation denied"):
                client.request("POST", runner.FIXTURE_D1_QUERY, {**body, "sql": "DELETE FROM users"})
            with self.assertRaisesRegex(ValueError, "operation denied"):
                runner.Cloudflare("synthetic-test-token-not-real").request("POST", runner.FIXTURE_D1_QUERY, body)
            send.assert_called_once()

    def test_foreign_mapping_blocks_rollback(self):
        remote = Remote()
        remote.version = runner.checks.PROBE_VERSION
        remote.domains = [{"hostname": "unrelated.example"}]
        with self.assertRaisesRegex(ValueError, "Unexpected domain"):
            runner.teardown(remote, True, True)
        self.assertEqual(remote.writes, [])
        self.assertEqual(remote.version, runner.checks.PROBE_VERSION)

    def test_recovery_removes_only_the_pinned_40_character_mapping(self):
        remote = Remote()
        remote.mapping_id = runner.RECOVERY_DOMAIN
        remote.version = runner.checks.PROBE_VERSION
        remote.domains = [{**runner.DOMAIN, "id": remote.mapping_id}]
        result = runner.recover(remote, lambda: None)
        self.assertTrue(result["hostname_removed"])
        self.assertEqual(remote.writes, [
            ("DELETE", runner.DOMAINS + "/" + runner.RECOVERY_DOMAIN),
            ("POST", runner.deploy.DEPLOY_PATH),
        ])

    def test_recovery_resumes_after_the_mapping_was_removed(self):
        remote = Remote()
        remote.version = runner.checks.PROBE_VERSION
        result = runner.recover(remote, lambda: None)
        self.assertTrue(result["hostname_removed"])
        self.assertEqual(remote.writes, [("POST", runner.deploy.DEPLOY_PATH)])
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)

    def test_delete_accepts_an_empty_204_without_parsing_json(self):
        request = runner.urllib.request.Request("https://example.invalid", method="DELETE")
        with patch.object(runner.urllib.request, "build_opener") as build:
            response = build.return_value.open.return_value.__enter__.return_value
            response.status = 204
            self.assertEqual(runner.read_response(request), {"success": True})
            response.read.assert_not_called()

    def test_recovery_rejects_another_mapping_on_the_same_hostname(self):
        remote = Remote()
        remote.version = runner.checks.PROBE_VERSION
        remote.domains = [{**runner.DOMAIN, "id": remote.mapping_id}]
        with self.assertRaisesRegex(ValueError, "mapping"):
            runner.recover(remote, lambda: None)
        self.assertEqual(remote.writes, [])

    def test_transport_accepts_observed_mapping_id_length(self):
        client = runner.Cloudflare("synthetic-token-has-24-characters")
        with patch.object(runner, "read_response", return_value={"success": True}) as read:
            client.request("DELETE", runner.DOMAINS + "/" + runner.RECOVERY_DOMAIN)
        self.assertEqual(read.call_args.args[0].method, "DELETE")

    def test_only_first_deployment_history_page_may_be_incomplete(self):
        client = runner.Cloudflare("synthetic-token-has-24-characters")
        history = {"deployments": [{"id": runner.checks.ROLLBACK_DEPLOYMENT}]}
        envelope = {"success": True, "result": history,
                    "result_info": {"page": 1, "total_pages": 2}}
        with patch.object(runner, "read_response", return_value=envelope):
            self.assertEqual(runner.active_deployments(client), history["deployments"])
            for path in (runner.DOMAINS, runner.ROUTES, runner.DNS):
                with self.subTest(path=path), self.assertRaisesRegex(ValueError, "verification failed"):
                    client.request("GET", path)
            envelope["result_info"] = {"page": 2, "total_pages": 2}
            with self.assertRaisesRegex(ValueError, "verification failed"):
                runner.active_deployments(client)

    def test_response_evidence_redacts_untrusted_values(self):
        headers = {"CF-Ray": "a64c9eb0cda85c61-CGK", "Server": "cloudflare",
                   "cf-mitigated": "challenge", "Location": "https://example.invalid/secret",
                   "Set-Cookie": "secret-token"}
        result = runner.response_evidence(403, headers)
        self.assertEqual(result, "http=403 ray=a64c9eb0cda85c61-CGK cloudflare-server=1 challenge=1 probe-origin=0")
        self.assertNotIn("secret", result)
        self.assertIn("ray=unavailable", runner.response_evidence(403, {"CF-Ray": "secret\nvalue"}))
        self.assertFalse(runner.access_intercepts(403, headers))

    def test_only_pinned_access_intercept_passes(self):
        location = "https://" + runner.checks.ACCESS_ORIGIN + "/cdn-cgi/access/login/" + runner.checks.HOST
        self.assertTrue(runner.access_intercepts(302, {"Location": location}))
        self.assertFalse(runner.access_intercepts(302, {"Location": location.replace(".com", ".com.invalid")}))
        self.assertFalse(runner.access_intercepts(404, {}))
        with self.assertRaisesRegex(ValueError, "reached"):
            runner.access_intercepts(404, {"X-Thebe-Manager-Staging-Probe": "inert-origin"})

    def test_chromium_verifies_redirect_without_inheriting_tokens(self):
        location = "https://" + runner.checks.ACCESS_ORIGIN + "/cdn-cgi/access/login/" + runner.checks.HOST
        response = {"status": 302, "headers": {"Location": location}}
        with patch.dict(runner.os.environ, {"GH_TOKEN": "secret",
                                            "MANAGER_PRIVATE_INGRESS_TEST_TOKEN": "secret"}):
            with patch.object(runner.subprocess, "run") as browser:
                browser.return_value.stdout = runner.json.dumps(response)
                runner.check_anonymous("/auth")
        self.assertEqual(browser.call_args.args[0][-1], "https://" + runner.checks.HOST + "/auth")
        self.assertFalse(any("TOKEN" in k for k in browser.call_args.kwargs["env"]))

    def test_chromium_failures_restore_worker_and_remove_ingress(self):
        cases = (
            (None, "redirect not verified"),
            (runner.subprocess.CalledProcessError(1, "node", stderr="sensitive"), "navigation failed"),
            (runner.subprocess.TimeoutExpired("node", 25, stderr="sensitive"), "navigation timed out"),
        )
        for error, message in cases:
            with self.subTest(message=message):
                remote = Remote()
                with patch.object(runner, "preflight"), patch.object(runner.subprocess, "run") as browser:
                    browser.side_effect = error
                    browser.return_value.stdout = '{"status":403,"headers":{}}'
                    with self.assertRaisesRegex(ValueError, message) as failure:
                        runner.run(remote, lambda: None, check_dns=lambda _: None)
                self.assertIsNone(failure.exception.__cause__)
                self.assertEqual(remote.domains, [])
                self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)
                self.assertEqual([x[0] for x in remote.writes], ["POST", "PUT", "DELETE", "POST"])

    def test_interactive_mode_rejects_anonymous_only_approvals(self):
        sha = "a" * 40
        args = SimpleNamespace(mode="interactive", sha=sha, owner=1, reviewer=2)
        env = {
            "GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": runner.q.REPO,
            "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_ACTOR": "adinosassist-stack",
            "GITHUB_REF": "refs/heads/main", "GITHUB_SHA": sha, "GH_TOKEN": "synthetic",
            "GITHUB_WORKFLOW_REF": runner.q.REPO + "/" + runner.WORKFLOW + "@refs/heads/main",
        }
        common = "\n".join((runner.q.NO_PRODUCTION, sha, runner.checks.HOST, runner.checks.PROBE_VERSION,
                            runner.checks.PROBE_SHA256, runner.checks.ROLLBACK_VERSION,
                            runner.checks.ROLLBACK_DEPLOYMENT, runner.q.ACCOUNT, runner.q.ZONE,
                            runner.q.WORKER_ID, runner.q.D1))

        def response(token, path):
            if path == "/branches/main":
                return {"commit": {"sha": sha}}
            actor = runner.OWNER_REVIEWER[int(path.rsplit("/", 1)[-1]) - 1]
            return {"user": {"login": actor}, "issue_url": runner.deploy.GH_API + "/issues/2599",
                    "body": header + "\n" + common}

        header = runner.ACTION + "\nANONYMOUS_PROBE_AND_TEARDOWN_ONLY"
        with patch.object(runner.deploy, "github_get", side_effect=response):
            with self.assertRaisesRegex(ValueError, "Approval differs"):
                runner.authorize(args, env)
            header = (runner.INTERACTIVE_ACTION + "\nINERT_PROBE_INTERACTIVE_AND_TEARDOWN_ONLY"
                      "\nINTERACTIVE_WINDOW_480_SECONDS")
            runner.authorize(args, env)

    def test_functional_approval_requires_exact_fixture_and_candidate(self):
        from manager_private_functional_preflight import CANDIDATE, CANDIDATE_ASSET_MANIFEST, UPLOAD_RUN, UPLOAD_ATTEMPT, upload

        sha = "a" * 40
        fixture = "6b13a958-788a-478a-ba99-ea01d14a5a84"
        args = SimpleNamespace(mode="functional", sha=sha, owner=1, reviewer=2, fixture=fixture, seed_run="123")
        env = {
            "GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": runner.q.REPO,
            "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_ACTOR": "adinosassist-stack",
            "GITHUB_REF": "refs/heads/main", "GITHUB_SHA": sha, "GH_TOKEN": "synthetic",
            "GITHUB_WORKFLOW_REF": runner.q.REPO + "/" + runner.WORKFLOW + "@refs/heads/main",
        }
        required = (runner.FUNCTIONAL_ACTION, sha, runner.q.NO_PRODUCTION, runner.checks.HOST,
                    runner.checks.PROBE_VERSION, runner.checks.PROBE_SHA256,
                    runner.checks.ROLLBACK_VERSION, runner.q.ACCOUNT, runner.q.ZONE,
                    runner.q.WORKER_ID, runner.q.D1, CANDIDATE, upload.WORKER, CANDIDATE_ASSET_MANIFEST,
                    f"{UPLOAD_RUN}/{UPLOAD_ATTEMPT}", runner.FUNCTIONAL_ROLLBACK,
                    "SYNTHETIC_FIXTURE_AND_TEARDOWN_ONLY", "SEED_RUN 123")
        body = "\n".join(required)

        def response(_token, path):
            if path == "/branches/main":
                return {"commit": {"sha": sha}}
            actor = runner.OWNER_REVIEWER[int(path.rsplit("/", 1)[-1]) - 1]
            return {"user": {"login": actor}, "issue_url": runner.deploy.GH_API + "/issues/2599",
                    "body": body}

        with patch.object(runner.deploy, "github_get", side_effect=response):
            with self.assertRaisesRegex(ValueError, "Approval differs"):
                runner.authorize(args, env)
            body += "\n" + fixture
            runner.authorize(args, env)

    def test_interactive_receipts_require_both_authors_and_the_current_attempt(self):
        sha = "a" * 40
        body = (f"MANAGER_INERT_ACCESS_WITNESSED 42/2 {sha}\n"
                "ALLOWLISTED_TESTER_REACHED_INERT_PROBE\nUNLISTED_TEST_IDENTITY_DENIED")
        owner = {"user": {"login": "adinosassist-stack"},
                 "issue_url": runner.deploy.GH_API + "/issues/2599",
                 "created_at": "2026-12-04T20:00:00Z", "body": body}
        reviewer = {**owner, "user": {"login": "thusico"}}
        old = {**reviewer, "created_at": "2026-12-04T19:59:59Z"}
        wrong_attempt = {**reviewer, "body": body.replace("42/2", "42/1")}
        check_main = Mock()
        now = runner.datetime(2026, 12, 4, 20, 0, tzinfo=runner.timezone.utc)
        with patch.object(runner, "datetime") as clock, patch.object(runner.time, "sleep") as wait:
            clock.now.return_value = now
            with patch.object(runner.deploy, "github_get",
                              side_effect=[[owner, old, wrong_attempt], [owner, reviewer]]):
                runner.wait_interactive_evidence("synthetic", sha, "42", "2", check_main)
        self.assertEqual(check_main.call_count, 2)
        wait.assert_called_once()

    def test_interactive_timeout_removes_ingress_and_restores_worker(self):
        remote = Remote()
        checked = []

        def evidence():
            self.assertEqual(tuple(checked), runner.PATHS)
            self.assertEqual(remote.version, runner.checks.PROBE_VERSION)
            self.assertEqual(len(remote.domains), 1)
            with patch.object(runner.time, "monotonic", side_effect=[0, 481]):
                runner.wait_interactive_evidence("synthetic", "a" * 40, "42", "2", Mock())

        with patch.object(runner, "preflight"):
            with self.assertRaisesRegex(ValueError, "receipts missing"):
                runner.run(remote, lambda: None, checked.append, lambda _: None,
                           interactive_evidence=evidence)
        self.assertEqual(remote.domains, [])
        self.assertEqual(remote.version, runner.checks.ROLLBACK_VERSION)
        self.assertEqual([method for method, _ in remote.writes], ["POST", "PUT", "DELETE", "POST"])

    @staticmethod
    def reject_path(path):
        raise ValueError("validation failed")
