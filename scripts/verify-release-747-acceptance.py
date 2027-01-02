"""Validate documented, independently reviewed Release 747 acceptance; not a deployment authority."""
import argparse
import json
import re
from pathlib import Path

CANDIDATE = "6ba708a70e81d2a0c205a5ddfd488a7172e4eac1"
SOURCE = "7c2352250d24bebbf0cebdb50162b9b7b22416d5"
GATES = ("local_pdf_opening", "provider_continuity", "authenticated_customer_acceptance",
         "android_acceptance", "billing_and_paid_activation", "privacy_disclosures")
EVIDENCE = re.compile(r"https://github\.com/adinosassist-stack/botswana-compliance-platform/(?:actions/runs/[1-9][0-9]*|issues/[1-9][0-9]*|pull/[1-9][0-9]*)(?:#[A-Za-z0-9_-]+)?\Z")

def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate acceptance key")
        result[key] = value
    return result

def validate(record):
    if not isinstance(record, dict) or set(record) != {"schema", "candidate", "source", "cleanupRun", "pdfRehearsalRun", "sealRun", "sealArtifact", "gates"}:
        raise ValueError("unexpected acceptance record shape")
    if (type(record["schema"]) is not int or record["schema"] != 1 or record["candidate"] != CANDIDATE
            or record["source"] != SOURCE or type(record["cleanupRun"]) is not int or record["cleanupRun"] != 53196363629
            or type(record["pdfRehearsalRun"]) is not int or record["pdfRehearsalRun"] != 53170188118
            or type(record["sealRun"]) is not int or record["sealRun"] != 53283172162
            or type(record["sealArtifact"]) is not int or record["sealArtifact"] != 18460116095):
        raise ValueError("acceptance identity mismatch")
    gates = record["gates"]
    if not isinstance(gates, dict) or set(gates) != set(GATES):
        raise ValueError("all acceptance gates required")
    for name in GATES:
        gate = gates[name]
        if not isinstance(gate, dict) or set(gate) != {"status", "evidence", "summary"} or gate["status"] != "passed":
            raise ValueError("acceptance gate not passed: " + name)
        evidence = gate["evidence"]
        if not isinstance(evidence, list) or not 1 <= len(evidence) <= 10 or any(
                not isinstance(url, str) or not EVIDENCE.fullmatch(url) for url in evidence):
            raise ValueError("reviewable repository evidence required: " + name)
        if len(set(evidence)) != len(evidence) or not isinstance(gate["summary"], str) or not 12 <= len(gate["summary"].strip()) <= 2000:
            raise ValueError("bounded reviewed acceptance summary required: " + name)
    # This is shape and scope validation only. The independent review of the
    # actual evidence and the protected environment approval are mandatory.
    return {"candidate": CANDIDATE, "documentedGates": list(GATES), "authorization": False}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path)
    args = parser.parse_args()
    try:
        result = validate(json.loads(args.record.read_text(), object_pairs_hook=unique))
    except (ValueError, OSError, TypeError) as exc:
        parser.exit(2, f"Promotion acceptance blocked: {exc}\n")
    print(json.dumps(result, sort_keys=True))

if __name__ == "__main__":
    main()
