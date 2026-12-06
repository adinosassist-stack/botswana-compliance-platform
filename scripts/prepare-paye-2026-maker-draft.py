import hashlib
import json
import os
import subprocess
import tempfile
import urllib.parse
from pathlib import Path

ORIGIN = "https://thebedesk.com"
GAZETTE = "https://www.burs.org.bw/index.php/tax/tax-laws-2026?download=954%3Aincome-tax-act-amendment-2026"
PDF_SHA = "8fb24f6a111dd07ad858c3fa36c814695797715a49f368b08051f0266672aede"
PREFIX = "/api/platform/regulatory"
KEY = "bw.burs.paye.remittance.deadline"
TITLE = "Income Tax Act, 2026 (Act No. 13 of 2026) — Gazette and SI 93/2026"

def require(condition, message):
    if not condition:
        raise SystemExit(message)

def evidence():
    with tempfile.TemporaryDirectory() as folder:
        pdf = Path(folder) / "gazette.pdf"
        candidates = (GAZETTE, GAZETTE.replace("www.burs.org.bw", "burs.org.bw", 1))
        receipts = []
        for url in candidates:
            host = urllib.parse.urlsplit(url).hostname
            result = subprocess.run(
                ["curl", "--fail", "--silent", "--show-error", "--location",
                 "--proto", "=https", "--proto-redir", "=https",
                 "--max-time", "45", "--max-filesize", "10000000",
                 "--output", str(pdf), url], check=False
            )
            if result.returncode:
                receipts.append(f"{host}: curl exited {result.returncode}")
                continue
            payload = pdf.read_bytes()
            actual = hashlib.sha256(payload).hexdigest()
            receipts.append(f"{host}: {len(payload)} bytes, SHA-256 {actual}")
            if actual == PDF_SHA:
                print(f"Verified Gazette PDF from {host}", flush=True)
                break
        else:
            raise SystemExit("Gazette PDF digest not verified. " + "; ".join(receipts))
        data = subprocess.check_output(["pdftotext", str(pdf), "-"])
    require(262144 < len(data) <= 524288, "Unexpected Gazette text size")
    return data.decode("utf-8"), hashlib.sha256(data).hexdigest()

def run():
    content, digest = evidence()
    with tempfile.TemporaryDirectory() as folder:
        prepare_records(content, digest, Path(folder))

def prepare_records(content, digest, folder):
    jar = folder / "cookies"
    response_path = folder / "response.json"
    csrf = ""

    def api(path, data=None):
        args = ["curl", "--silent", "--show-error", "--max-time", "30", "--proto", "=https",
                "--cookie", str(jar), "--cookie-jar", str(jar),
                "--header", "Accept: application/json",
                "--output", str(response_path), "--write-out", "%{http_code}"]
        body = None
        if data is not None:
            args.extend(["--header", "Origin: " + ORIGIN,
                         "--header", "Content-Type: application/json", "--data-binary", "@-"])
            if csrf:
                args.extend(["--header", "X-CSRF-Token: " + csrf])
            body = json.dumps(data).encode()
        response = subprocess.run([*args, ORIGIN + path], input=body, capture_output=True, check=False)
        status = response.stdout.decode("ascii", errors="replace")
        require(response.returncode == 0 and status in {"200", "201"},
                f"Maker request failed for {path}: HTTP {status}, curl exit {response.returncode}")
        return json.loads(response_path.read_bytes())

    require(api("/api/version").get("sourceSha") == os.environ["EXPECTED_LIVE_SOURCE_SHA"],
            "Live source changed")
    login = api("/api/auth/login", {"email": os.environ["MAKER_EMAIL"], "password": os.environ["MAKER_PASSWORD"]})
    csrf = str(login.get("csrfToken") or "")
    require(login.get("ok") is True and len(csrf) >= 20, "Maker login failed")
    require(api(PREFIX + "/status").get("role") in {"editor", "admin"}, "Maker role required")

    def inventory(kind):
        items = api(PREFIX + "/" + kind)["items"]
        require(len(items) < 500, "Inventory may be truncated")
        return items

    sources = [s for s in inventory("sources") if s["source_url"] == GAZETTE or s["title"] == TITLE]
    rules = [r for r in inventory("rules") if r["rule_key"] == KEY]
    require(len(sources) <= 1, "Ambiguous Gazette source")
    require(1 <= len(rules) <= 2, "Unexpected PAYE rule history")
    prior = next((r for r in rules if r["version"] == 1), None)
    require(prior and prior["status"] == "draft" and json.loads(prior["action_json"]).get("dueDaysAfterPeriodEnd") == 15,
            "Expected legacy draft differs")
    draft = next((r for r in rules if r["version"] == 2), None)
    require(len(rules) == 1 or (draft and sources), "Unexpected current PAYE version")
    if sources:
        source = sources[0]
        require(all(source[k] == v for k, v in {
            "jurisdiction": "BW", "authority": "BURS", "title": TITLE, "source_url": GAZETTE,
            "publication_date": "2026-07-01", "effective_date": "2026-07-01", "status": "pending",
        }.items()), "Existing Gazette source differs")
        sid = source["id"]
    else:
        sid = api(PREFIX + "/sources", {
            "jurisdiction": "BW", "authority": "BURS", "title": TITLE, "sourceUrl": GAZETTE,
            "sourceType": "official", "publicationDate": "2026-07-01", "effectiveDate": "2026-07-01",
            "notes": "Full PDF SHA-256 " + PDF_SHA,
        })["id"]
        source = next(s for s in inventory("sources") if s["id"] == sid)
    require(api("/api/version").get("sourceSha") == os.environ["EXPECTED_LIVE_SOURCE_SHA"], "Live source changed")
    if source["latest_snapshot_version"] == 0:
        require(not draft, "Existing draft has no snapshot")
        snapshot = api(PREFIX + "/sources/" + urllib.parse.quote(sid, safe="") + "/snapshot", {"content": content})
        require(snapshot.get("version") == 1 and snapshot.get("contentHash") == digest, "Snapshot digest differs")
    source = next(s for s in inventory("sources") if s["id"] == sid)
    require(source["status"] == "pending" and source["verification_status"] == "verified"
            and source["latest_snapshot_version"] == 1 and source["content_hash"] == digest, "Gazette readback differs")

    action = {"operationalization": "pending_paye_business_day_calendar",
              "dueDaysAfterPeriodEnd": 14,
              "obligation": {"key": "paye-monthly-remittance", "title": "Remit employer PAYE",
                             "description": "June–July transition payments require independent review."}}
    if not draft:
        require(api("/api/version").get("sourceSha") == os.environ["EXPECTED_LIVE_SOURCE_SHA"], "Live source changed")
        result = api(PREFIX + "/rules", {
            "ruleKey": KEY, "title": "Employer PAYE remittance — 2026 draft",
            "summary": "Section 138 proposal. Confirm the statutory payment month and next business day before scheduling.",
            "applicability": {"requiresEmployer": True, "requiresPaye": True},
            "action": action, "sourceIds": [sid], "effectiveFrom": "2026-07-01",
            "confidence": "medium", "supersedesRuleId": prior["id"],
        })
        require(result.get("status") == "draft" and result.get("version") == 2, "Draft creation differs")
    draft = next(r for r in inventory("rules") if r["rule_key"] == KEY and r["version"] == 2)
    require(draft["status"] == "draft" and draft["effective_from"] == "2026-07-01"
            and json.loads(draft["source_ids_json"]) == [sid]
            and json.loads(draft["action_json"]) == action, "Draft readback differs")
    print("Verified pending Gazette snapshot and PAYE draft v2", sid, draft["id"], draft["definition_hash"])

if __name__ == "__main__":
    run()
