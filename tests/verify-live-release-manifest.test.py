import contextlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
from pathlib import Path
import threading
import unittest

spec = importlib.util.spec_from_file_location("manifest", Path(__file__).resolve().parents[1] / "scripts/verify-live-release-manifest.py")
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
SOURCE = "a" * 40


def manifest(**changes):
    return {"ok": True, "release": "production", "releaseSequence": 744, "sourceSha": SOURCE, "version": "v78.1.21.101", **changes}


class LiveManifest(unittest.TestCase):
    def check(self, replies, expected, calls):
        observed, pauses, agents = [], [], []
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                observed.append(self.path)
                agents.append(self.headers.get("User-Agent", ""))
                status, body = replies[min(len(observed) - 1, len(replies) - 1)]
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                if status == 302:
                    self.send_header("Location", "/unexpected")
                self.end_headers()
                self.wfile.write(body if isinstance(body, bytes) else json.dumps(body).encode())
            def log_message(self, *args):
                pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        output = io.StringIO()
        try:
            with contextlib.redirect_stdout(output):
                result = v.verify(SOURCE, 744, endpoint=f"http://127.0.0.1:{server.server_port}/api/version", sleep=pauses.append)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
        self.assertEqual(result, expected)
        self.assertEqual(len(observed), calls)
        self.assertEqual(pauses, [v.DELAY_SECONDS] * (calls - 1))
        self.last_agents = agents
        return [json.loads(line.split(" ", 1)[1]) for line in output.getvalue().splitlines()]

    def test_exact_identity(self):
        self.check([(200, manifest())], True, 1)

    def test_stale_version_then_exact(self):
        self.check([(200, manifest(releaseSequence=743)), (200, manifest())], True, 2)

    def test_persistent_wrong_source_fails(self):
        self.check([(200, manifest(sourceSha="b" * 40))], False, v.ATTEMPTS)

    def test_wrong_release_fails(self):
        self.check([(200, manifest(release="staging"))], False, v.ATTEMPTS)

    def test_false_ok_fails(self):
        self.check([(200, manifest(ok=False))], False, v.ATTEMPTS)

    def test_non_200_identity_fails(self):
        self.check([(202, manifest())], False, v.ATTEMPTS)

    def test_redirect_is_not_followed(self):
        self.check([(302, manifest())], False, v.ATTEMPTS)

    def test_invalid_expected_identity_is_rejected(self):
        with self.assertRaises(ValueError):
            v.verify("invalid", 744)

    def test_invalid_json_then_exact(self):
        self.check([(200, b"not JSON"), (200, manifest())], True, 2)

    def test_http_failure_then_exact(self):
        self.check([(503, {"error": "temporary"}), (200, manifest())], True, 2)

    def test_access_denied_stops_without_retry(self):
        self.check([(403, {"error_code": 1010}), (200, manifest())], False, 1)

    def test_curl_uses_its_own_signature(self):
        self.check([(200, manifest())], True, 1)
        self.assertTrue(self.last_agents[0].startswith("curl/"))

    def test_oversized_response_then_exact(self):
        rows = self.check([(200, b"x" * (v.MAX_BYTES + 1)), (200, manifest())], True, 2)
        self.assertEqual(rows[0]["reason"], "oversized_response")

    def test_non_object_json_fails(self):
        self.check([(200, [])], False, v.ATTEMPTS)

    def test_logs_only_allowlisted_public_fields(self):
        rows = self.check([(200, manifest(privateField="do-not-log"))], True, 1)
        self.assertNotIn("privateField", rows[0])
        self.assertNotIn("do-not-log", json.dumps(rows))


if __name__ == "__main__":
    unittest.main()
