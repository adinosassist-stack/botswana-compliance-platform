"""Read-only Release 747 archive-pair preflight. Does not authorize or execute promotion."""
import argparse
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tomllib
import zipfile

_spec = importlib.util.spec_from_file_location(
    "seal747", Path(__file__).with_name("qualify-release-747-hosted-acceptance.py"))
seal = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(seal)
require, sha = seal.require, seal.sha

BASELINE = "f7744a0d7f95c0f25ff03cd698e29a6b4e8c020f"
BASELINE_TREE = "6fb76e23e2fe0468ae2ae78ff59a4de86b402062"
BASELINE_SOURCE = "9d056a76e3ac287df198aa7420ecc5adb79ea64e"
BASELINE_OUTER = "159252bd81ac0f8e7e1d25f68bc245f2f7d8c0fc5cc419fe6d1fa2428f16f0ed"
BASELINE_INNER = "c60ede4d1637bfbc5c0d3e39026a307e26239556663af28e4bbe655c8cdcb191"
BASELINE_ARTIFACT = 18319972936
STORE_ARTIFACT = 18357149441
STORE_OUTER = "ef37d377e9f77295010b514aeb068f5df2d62de6dd090c8414bdc568c907f774"
STORE_SOURCE = "acebabf3e8e463e83d7f8f6cd6762db4c5cf734f"
BASELINE_WORKER = "2af7ebaa-ba39-4fc4-8c4d-3e9906d3d2a5"
SOURCE_HASHES = {
    "package-lock.json": "40307c1cd1b02b56971100bf4f5a682906a115de953e6a7fd01703f14aa72c12",
    "db/drafts/vendor-retail-phase0.sql": "b9a39e3caede4c27b2eeb5bd1309dd0f68e6a726acd0c5fdefa300e9511ce47d",
    "docs/ai-export-production-schema-candidate.sql": "b6c81a56bea6fee2d454f08d6f97418e67d14350069b91dbfab5b9e3e914d398",
}


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args])


def source_files(repo, commit, tree, count):
    require(git(repo, "rev-parse", commit + "^{commit}").decode().strip() == commit
            and git(repo, "rev-parse", commit + "^{tree}").decode().strip() == tree,
            "exact commit/tree unavailable")
    entries = git(repo, "ls-tree", "-rz", commit).split(b"\0")
    expected = set()
    for entry in filter(None, entries):
        meta, name = entry.split(b"\t", 1)
        mode, kind, _ = meta.split(b" ")
        require(mode in (b"100644", b"100755") and kind == b"blob",
                "non-regular git entry")
        expected.add(name.decode())
    result = {}
    with tarfile.open(fileobj=io.BytesIO(git(repo, "archive", commit)), mode="r:") as archive:
        for item in archive:
            if item.isdir():
                continue
            require(item.isfile() and item.name not in result, "unsafe git archive entry")
            result[item.name] = archive.extractfile(item).read()
    require(set(result) == expected and len(result) == count, "git inventory mismatch")
    return result


def validate_source_pair(old, new):
    require(json.loads(old["release/production.json"]) == {
        "schema": 1, "release": "production", "sequence": 746, "sourceSha": BASELINE_SOURCE},
        "rollback manifest mismatch")
    require(json.loads(new["release/production.json"]) == {
        "schema": 1, "release": "production", "sequence": 747, "sourceSha": seal.SOURCE},
        "candidate manifest mismatch")
    added = new.keys() - old.keys()
    removed = old.keys() - new.keys()
    modified = {name for name in old.keys() & new.keys() if old[name] != new[name]}
    require(len(added) == 38 and not removed and len(modified) == 32, "source scope mismatch")
    require(all(sha(new[name]) == value for name, value in SOURCE_HASHES.items()),
            "dependency or prepared SQL drift")
    require(old["cloudflare/wrangler.toml"] == new["cloudflare/wrangler.toml"],
            "unexpected sealed production configuration change")
    config = tomllib.loads(new["cloudflare/wrangler.toml"].decode())
    require(config["vars"]["THEBE_AI_EXPORTS_ENABLED"] == "false"
            and config["vars"].get("THEBE_VENDOR_MODE_ENABLED", "false") == "false",
            "sealed feature configuration unexpectedly active")
    require({b["binding"] for b in config["d1_databases"]} == {"DB"}
            and {b["binding"] for b in config["r2_buckets"]} == {"EVIDENCE"},
            "unexpected sealed storage binding")
    return {"added": len(added), "modified": len(modified), "removed": len(removed)}


def read_rollback(path):
    raw = Path(path).read_bytes()
    require(sha(raw) == BASELINE_OUTER, "rollback outer digest mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        outer = seal.regular_files(archive)
    names = [name for name in outer if name.startswith("dist/") and name.endswith("_RELEASE_SEALED.zip")]
    require(len(names) == 1, "rollback archive inventory mismatch")
    name = names[0]
    inner = outer[name]
    require(sha(inner) == BASELINE_INNER
            and outer[name + ".sha256"].decode().split() == [BASELINE_INNER, Path(name).name],
            "rollback inner digest or sidecar mismatch")
    with zipfile.ZipFile(io.BytesIO(inner)) as archive:
        return seal.regular_files(archive)


def validate_store_receipt(receipt):
    require(receipt["operation"] == "recover-production-stores"
            and receipt["source"] == STORE_SOURCE
            and receipt["prepared"] is True and receipt["activation"] is False
            and receipt["workerVersion"] == BASELINE_WORKER,
            "store preparation identity or activation mismatch")
    require(receipt["sqlHashes"] == {
        "vendor": SOURCE_HASHES["db/drafts/vendor-retail-phase0.sql"],
        "ai": SOURCE_HASHES["docs/ai-export-production-schema-candidate.sql"]},
        "store SQL receipt mismatch")
    require(receipt["steps"] == [
        "read_only_preflight", "receipt_resources_reverified",
        "private_bucket_and_backstop_verified", "new_database_recovery",
        "ai_schema_application_requested", "ai_schema_verified", "vendor_recovery",
        "vendor_schema_application_requested", "prepared_features_off"],
        "store recovery sequence mismatch")


def read_store_receipt(path):
    raw = Path(path).read_bytes()
    require(sha(raw) == STORE_OUTER, "store receipt digest mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        files = seal.regular_files(archive)
    require(set(files) == {"thebe-production-store-receipt.json"},
            "store receipt inventory mismatch")
    validate_store_receipt(json.loads(files["thebe-production-store-receipt.json"]))


def validate_archive(source, sealed):
    require(set(sealed) == set(source) | seal.GENERATED, "sealed inventory differs from Git")
    require(all(sealed[name] == data for name, data in source.items()),
            "sealed content differs from Git")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--source-only", action="store_true")
    parser.add_argument("--rollback", type=Path)
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--stores", type=Path)
    args = parser.parse_args()
    if args.source_only:
        require(args.rollback is None and args.candidate is None and args.stores is None, "source-only rejects archive arguments")
    else:
        require(args.rollback is not None and args.candidate is not None, "both exact archives required")
        require(args.stores is not None, "exact store receipt required")
    old = source_files(args.repo, BASELINE, BASELINE_TREE, 3625)
    new = source_files(args.repo, seal.CANDIDATE, seal.TREE, 3663)
    scope = validate_source_pair(old, new)
    if not args.source_only:
        validate_archive(old, read_rollback(args.rollback))
        validate_archive(new, seal.read_seal(args.candidate))
        read_store_receipt(args.stores)
    print(json.dumps({
        "candidate": seal.CANDIDATE, "rollback": BASELINE, "scope": scope,
        "sourcePairVerified": True, "archivePairVerified": not args.source_only,
        "candidateArtifact": seal.ARTIFACT, "rollbackArtifact": BASELINE_ARTIFACT,
        "storeArtifact": STORE_ARTIFACT, "historicalStoreReceiptVerified": not args.source_only,
        "sealedVendorEnabled": False, "sealedAiExportsEnabled": False,
        "activationAuthorized": False, "productionChanges": False,
        "liveAcceptanceVerified": False, "promotionAuthorized": False,
    }, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        raise SystemExit(f"Release 747 preflight failed: {error}")
