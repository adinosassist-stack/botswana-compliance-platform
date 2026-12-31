"""Bounded, read-only confirmation of the exact public production release identity."""
import argparse
import json
import re
import time
import urllib.error
import urllib.request

ENDPOINT = "https://thebedesk.com/api/version"
ATTEMPTS = 6
TIMEOUT_SECONDS = 5
DELAY_SECONDS = 3
MAX_BYTES = 8192


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None


def verify(source, sequence, *, endpoint=ENDPOINT, sleep=time.sleep):
    if not re.fullmatch(r"[0-9a-f]{40}", source) or type(sequence) is not int or sequence < 1:
        raise ValueError("Expected an exact source SHA and positive release sequence")
    opener = urllib.request.build_opener(NoRedirects)
    for attempt in range(1, ATTEMPTS + 1):
        observed = {"attempt": attempt, "matched": False}
        try:
            request = urllib.request.Request(endpoint, headers={"Accept": "application/json", "Cache-Control": "no-cache"})
            with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
                observed["httpStatus"] = response.status
                raw = response.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                observed["reason"] = "oversized_response"
            else:
                value = json.loads(raw)
                if not isinstance(value, dict):
                    observed["reason"] = "invalid_manifest"
                else:
                    for key, pattern in [("release", r"[a-z]{1,32}"), ("sourceSha", r"[0-9a-f]{40}"), ("version", r"[A-Za-z0-9._-]{1,64}")]:
                        item = value.get(key)
                        if isinstance(item, str) and re.fullmatch(pattern, item):
                            observed[key] = item
                    if type(value.get("releaseSequence")) is int:
                        observed["releaseSequence"] = value["releaseSequence"]
                    observed["matched"] = (observed["httpStatus"] == 200 and value.get("ok") is True and value.get("release") == "production"
                                           and type(value.get("releaseSequence")) is int
                                           and value["releaseSequence"] == sequence and value.get("sourceSha") == source)
                    observed["reason"] = "exact_identity" if observed["matched"] else "identity_mismatch"
        except urllib.error.HTTPError as error:
            observed.update(httpStatus=error.code, reason="http_error")
        except (urllib.error.URLError, TimeoutError, OSError):
            observed["reason"] = "transport_error"
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
            observed["reason"] = "invalid_json"
        print("LIVE_RELEASE_MANIFEST " + json.dumps(observed, sort_keys=True), flush=True)
        if observed["matched"]:
            return True
        if attempt < ATTEMPTS:
            sleep(DELAY_SECONDS)
    return False


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--sequence", type=int, required=True)
    args = parser.parse_args()
    try:
        passed = verify(args.source, args.sequence)
    except ValueError as error:
        parser.error(str(error))
    raise SystemExit(0 if passed else 1)
