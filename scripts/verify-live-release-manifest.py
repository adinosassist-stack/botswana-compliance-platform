"""Bounded, read-only confirmation of the exact public production release identity."""
import argparse
import json
import re
from pathlib import Path
import subprocess
import tempfile
import time

ENDPOINT = "https://thebedesk.com/api/version"
ATTEMPTS = 6
TIMEOUT_SECONDS = 5
DELAY_SECONDS = 3
MAX_BYTES = 8192


def verify(source, sequence, *, endpoint=ENDPOINT, sleep=time.sleep):
    if not re.fullmatch(r"[0-9a-f]{40}", source) or type(sequence) is not int or sequence < 1:
        raise ValueError("Expected an exact source SHA and positive release sequence")
    for attempt in range(1, ATTEMPTS + 1):
        observed = {"attempt": attempt, "matched": False}
        try:
            # Use the established release-workflow client with its own signature.
            # Disable local curl configuration; do not follow redirects or retry here.
            with tempfile.TemporaryDirectory(prefix="thebe-manifest-") as directory:
                body = Path(directory) / "manifest.json"
                result = subprocess.run([
                    "curl", "--disable", "--silent", "--show-error",
                    "--proto", "=http,https", "--max-redirs", "0", "--retry", "0",
                    "--connect-timeout", str(TIMEOUT_SECONDS), "--max-time", str(TIMEOUT_SECONDS),
                    "--max-filesize", str(MAX_BYTES), "--header", "Accept: application/json",
                    "--header", "Cache-Control: no-cache", "--output", str(body),
                    "--write-out", "%{http_code}", "--url", endpoint,
                ], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=TIMEOUT_SECONDS + 1)
                status = result.stdout.decode("ascii").strip()
                observed["httpStatus"] = int(status) if re.fullmatch(r"[0-9]{3}", status) else 0
                raw = b""
                if body.exists():
                    with body.open("rb") as response:
                        raw = response.read(MAX_BYTES + 1)
            if observed["httpStatus"] == 403:
                observed["reason"] = "access_denied"
            elif result.returncode == 63 or len(raw) > MAX_BYTES:
                observed["reason"] = "oversized_response"
            elif result.returncode != 0:
                observed["reason"] = "transport_error"
            elif observed["httpStatus"] != 200:
                observed["reason"] = "http_error"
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
        except (subprocess.TimeoutExpired, TimeoutError, OSError):
            observed["reason"] = "transport_error"
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
            observed["reason"] = "invalid_json"
        print("LIVE_RELEASE_MANIFEST " + json.dumps(observed, sort_keys=True), flush=True)
        if observed["matched"]:
            return True
        if observed.get("httpStatus") == 403:
            return False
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
