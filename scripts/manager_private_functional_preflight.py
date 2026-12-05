"""Validate the functional candidate before staging ingress."""
import base64
import hashlib
import importlib.util
from pathlib import Path

import manager_private_ingress_preflight as ingress

CANDIDATE = "6b13a958-788a-478a-ba99-ea01d14a5a83"
UPLOAD_RUN = 47429884554
UPLOAD_ATTEMPT = 4
CANDIDATE_ASSET_MANIFEST = "c6c848d45982fc49420c02ef123c39e1e210a3771c0e30d8f6a7a1164f74e30a"

path = Path(__file__).with_name("manager-refreshed-version-offline-plan.py")
spec = importlib.util.spec_from_file_location("manager_upload_plan", path)
upload = importlib.util.module_from_spec(spec)
spec.loader.exec_module(upload)


def verify_candidate(version):
    """Verify live module bytes and the exact reviewed binding contract."""
    ingress.require(
        version.get("id") == CANDIDATE
        and version.get("main_module") == "worker.js"
        and version.get("compatibility_date") == "2026-09-03"
        and version.get("urls") == []
        and not version.get("deployed_on"),
        "Functional candidate version, runtime or exposure differs",
    )
    modules = version.get("modules")
    ingress.require(isinstance(modules, list) and len(modules) == 1, "Unexpected candidate modules")
    module = modules[0]
    ingress.require(
        module.get("name") == "worker.js"
        and module.get("content_type") == "application/javascript+module",
        "Unexpected candidate main module",
    )
    try:
        worker = base64.b64decode(module["content_base64"], validate=True)
    except (KeyError, TypeError, ValueError):
        raise ValueError("Invalid candidate module bytes") from None
    ingress.require(hashlib.sha256(worker).hexdigest() == upload.WORKER, "Candidate worker checksum differs")

    origin = "https://" + upload.HOST
    flags = dict.fromkeys(upload.FUNCTIONAL_FLAGS, "true")
    flags.update(dict.fromkeys((
        "MANAGER_ACCESS_PROVISIONING_ENABLED", "EVIDENCE_UPLOADS_ENABLED",
        "POP_UPLOAD_STAGING_ENABLED", "THEBE_AI_EXPORTS_ENABLED", "THEBE_GENERAL_AI_ENABLED",
    ), "false"))
    flags.update(APP_ENV="staging", PAYMENT_PROVIDER="none", REGISTRATION_MODE="hold",
                 PUBLIC_APP_URL=origin, PUBLIC_ORIGIN=origin)
    expected = {
        ("DB", "d1", upload.DB), ("ASSETS", "assets", None),
        ("SESSION_SECRET", "secret_text", None),
        *((name, "plain_text", value) for name, value in flags.items()),
    }
    bindings = version.get("bindings")
    ingress.require(isinstance(bindings, list) and len(bindings) == len(expected), "Unexpected binding inventory")
    actual = set()
    for binding in bindings:
        name, kind = binding.get("name"), binding.get("type")
        if kind == "secret_text":
            ingress.require("text" not in binding, "Secret material in version response")
        value = binding.get("database_id") if kind == "d1" else binding.get("text")
        actual.add((name, kind, value))
    ingress.require(actual == expected, "Functional candidate bindings differ")


def main():
    import argparse
    import json

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version_receipt", type=Path,
                        help="Cloudflare version API response captured with include=modules")
    args = parser.parse_args()
    try:
        payload = json.loads(args.version_receipt.read_text(encoding="utf-8"))
        ingress.require(payload.get("success") is True, "Cloudflare version read failed")
        verify_candidate(payload["result"])
    except (AttributeError, KeyError, OSError, TypeError, ValueError):
        raise SystemExit("Functional candidate readback failed verification") from None
    print(json.dumps({"candidate": CANDIDATE, "upload_run": UPLOAD_RUN,
                      "upload_attempt": UPLOAD_ATTEMPT, "readback": "verified"}))


if __name__ == "__main__":
    main()
