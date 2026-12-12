from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
from pathlib import Path
import unittest
from unittest.mock import patch

script = Path(__file__).resolve().parents[1] / "scripts" / "company-logo-browser-test-window.py"
spec = spec_from_file_location("company_logo_browser_window", script)
window = module_from_spec(spec)
spec.loader.exec_module(window)

class Response(BytesIO):
    def __init__(self, payload, status=200):
        super().__init__(payload)
        self.status = status

class TestWindowReadiness(unittest.TestCase):
    def test_accepts_empty_no_content_on_delete_only(self):
        for status in (200, 204):
            with patch.object(window.OPENER, "open", return_value=Response(b"", status)):
                self.assertEqual(window.request("https://example.test", "redacted", "detach", "DELETE"),
                                 {"success": True, "result": None})
        with patch.object(window.OPENER, "open", return_value=Response(b"", 204)):
            with self.assertRaises(ValueError):
                window.request("https://example.test", "redacted", "read")

    def test_waits_for_positive_public_dns_answer(self):
        with patch.object(window.OPENER, "open", side_effect=[
            Response(b'{"Status":3}'), Response(b'{"Status":3}')
        ]):
            self.assertFalse(window.public_dns_ready())
        with patch.object(window.OPENER, "open", return_value=Response(
            b'{"Status":0,"Answer":[{"type":1,"data":"192.0.2.1"}]}'
        )) as called:
            self.assertTrue(window.public_dns_ready())
            req = called.call_args.args[0]
            self.assertEqual(req.get_header("Accept"), "application/dns-json")
            self.assertIn("name=" + window.HOST, req.full_url)
            self.assertIn("type=A", req.full_url)

    def test_accepts_ipv6_only_dns(self):
        with patch.object(window.OPENER, "open", side_effect=[
            Response(b'{"Status":0,"Answer":[]}'),
            Response(b'{"Status":0,"Answer":[{"type":28,"data":"2001:db8::1"}]}'),
        ]) as called:
            self.assertTrue(window.public_dns_ready())
            self.assertEqual(called.call_count, 2)
            self.assertIn("type=AAAA", called.call_args_list[1].args[0].full_url)

    def test_dns_query_failure_for_one_family_does_not_hide_the_other(self):
        with patch.object(window.OPENER, "open", side_effect=[
            OSError("temporary DNS-over-HTTPS failure"),
            Response(b'{"Status":0,"Answer":[{"type":28,"data":"2001:db8::1"}]}'),
        ]):
            self.assertTrue(window.public_dns_ready())

    def test_redirect_diagnostics_omit_location_and_query(self):
        route = "/app/settings/company-logo/sign-in"
        location = f"https://{window.ACCESS_TEAM}/wrong-path?token=example-secret"
        details = []
        response = (302, {"Location": location, "CF-Ray": "1234567890abcdef-JNB"})
        with patch.object(window, "chromium_access_response", return_value=response):
            self.assertFalse(window.anonymous_denied(details))
        self.assertEqual(details, [{"route": route, "status": 302,
                                    "expectedAccessOrigin": True, "expectedAccessPath": False,
                                    "cloudflareChallenge": False, "cloudflareRay": "1234567890abcdef-JNB"}])

    def test_exact_access_redirect_is_still_required_on_all_routes(self):
        location = f"https://{window.ACCESS_TEAM}/cdn-cgi/access/login/{window.HOST}?token=example-secret"
        details = []
        with patch.object(window, "chromium_access_response", return_value=(302, {"Location": location})) as called:
            self.assertTrue(window.anonymous_denied(details))
            self.assertEqual(called.call_count, 3)
        self.assertEqual(details, [])

    def test_rollback_checks_bindings_on_the_active_version(self):
        binding_rows = [
            {"name": "DB", "type": "d1", "id": window.DB},
            {"name": "THEBE_COMPANY_LOGO_ENABLED", "type": "plain_text", "text": "false"},
            {"name": "COMPANY_LOGOS", "type": "r2_bucket", "bucket_name": window.BUCKET},
            {"name": "STAGING_AUTH", "type": "service", "service": window.AUTH},
        ]
        version_path = window.WORKER + window.BROWSER + "/versions/" + window.BROWSER_BASELINE
        def read(path, token):
            if path.endswith("/subdomain"):
                return {"result": {"enabled": False, "previews_enabled": False}}
            if path.startswith(window.DOMAINS + "?"):
                return {"result": []}
            self.assertEqual(path, version_path)
            return {"result": {"id": window.BROWSER_BASELINE, "resources": {"bindings": binding_rows}}}

        active = [{"version_id": window.BROWSER_BASELINE, "percentage": 100}]
        with patch.object(window, "versions", return_value=active), patch.object(window, "cf", side_effect=read):
            window.verify_private(window.BROWSER, window.BROWSER_BASELINE, "redacted")
            binding_rows[1]["text"] = "true"
            with self.assertRaisesRegex(RuntimeError, "Browser staging bindings differ"):
                window.verify_private(window.BROWSER, window.BROWSER_BASELINE, "redacted")

if __name__ == "__main__":
    unittest.main()
