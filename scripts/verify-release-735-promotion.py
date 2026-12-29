"""Read-only verification of the scoped Release 735 seal and rollback package."""

import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import zipfile


BASELINE = "8c84db5ce99f2e6cd6b72b85eb8bc1dfe2839819"
CANDIDATE = "efff98eaeaff7d517cfe2aac60ae974774663344"
BASELINE_DIGEST = "b1b81bb0b7d6a2808b3429f15c4affc148aef90e917ff5349685b9a50d2f6343"
CANDIDATE_DIGEST = "545177d081ca1b7351132c6c58fb0fec768ef2293f7e704360d36e3a879cd97b"
GENERATED = {"audit-report.json", "bf07-evidence.json", "bf07-provenance.json"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def git(*args):
    return subprocess.check_output(["git", *args])


def read_package(path, outer_digest, evidence_name):
    data = path.read_bytes()
    require(digest(data) == outer_digest, f"{path.name}: outer digest mismatch")
    with zipfile.ZipFile(io.BytesIO(data)) as outer:
        names = [name for name in outer.namelist() if name.endswith("RELEASE_SEALED.zip")]
        require(len(names) == 1, f"{path.name}: unexpected sealed archive count")
        name = names[0]
        archive = outer.read(name)
        sidecar = outer.read(name + ".sha256").decode().split()
        require(bool(sidecar) and digest(archive) == sidecar[0], f"{path.name}: inner digest mismatch")
        evidence = json.loads(outer.read(evidence_name)) if evidence_name else None
    with zipfile.ZipFile(io.BytesIO(archive)) as inner:
        files = [entry.filename for entry in inner.infolist() if not entry.is_dir()]
        require(len(files) == len(set(files)), f"{path.name}: duplicate archive entry")
        return {name: inner.read(name) for name in files}, evidence


def verify(rollback, candidate):
    old, _ = read_package(rollback, BASELINE_DIGEST, None)
    new, evidence = read_package(candidate, CANDIDATE_DIGEST, "_temp/website-735-evidence.json")
    require(evidence["baseline"] == BASELINE and evidence["releaseCandidate"] == CANDIDATE,
            "Seal baseline or candidate identity mismatch")
    require(evidence["releaseTree"] == git("rev-parse", CANDIDATE + "^{tree}").decode().strip(),
            "Sealed candidate tree mismatch")
    source = set(git("diff", "--name-only", "-z", BASELINE, CANDIDATE).decode().rstrip("\0").split("\0"))
    delta = {name for name in old.keys() | new.keys() if old.get(name) != new.get(name)}
    require(delta == source | GENERATED, "Archive delta differs from reviewed Git changes")
    require(not old.keys() - new.keys(), "Rollback package contains files missing from candidate")
    require(not any("migrations" in name.split("/") for name in delta), "Migration delta detected")

    refreshed_inputs = {
        "sbom.cdx.json": "qualifiedSbomSha256",
        "package-lock.json": "qualifiedLockSha256",
    }
    for name in source - refreshed_inputs.keys():
        for files, revision in ((old, BASELINE), (new, CANDIDATE)):
            if name in files:
                require(files[name] == git("show", f"{revision}:{name}"),
                        f"Archive bytes differ from Git at {revision[:8]}:{name}")
    for name, field in refreshed_inputs.items():
        require(digest(new[name]) == evidence[field] and new[name] == git("show", f"{CANDIDATE}:{name}"),
                f"{name}: candidate bytes or qualification digest mismatch")
    for name in ("cloudflare/wrangler.toml", "cloudflare/src/release-governance-entry.js"):
        require(old[name] == new[name], f"Production runtime boundary changed: {name}")
    print(f"Release 735 archive preflight passed: {len(source)} source changes, "
          f"{len(GENERATED)} generated changes, no removals or migrations.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rollback", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    try:
        verify(args.rollback, args.candidate)
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Release 735 archive preflight failed: {error}\n")
