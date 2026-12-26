"""Prepare an exact public-only workspace overlay for private staging review."""

import argparse
import importlib.util
import json
from pathlib import Path
import subprocess
import sys


CANDIDATE = "9dd825f8daa7d47d3c3d7da7f77e0a12109ba46f"
CANDIDATE_TREE = "374ac38b57e8462bb5bc36f4793c35199f770926"
ASSET_PATHS = {
    "assets/workspace-visual-consistency-v319.css",
    "js/owner-onboarding-journey-v1.js",
    "js/owner-workspace-circular-v3.mjs",
    "js/quotation-commercial-workspace.mjs",
    "js/quotation-workspace-host.mjs",
    "js/thebe-dock-recovery-geometry-v269.js",
    "js/workspace-readiness-v305.js",
}


def git(*args):
    return subprocess.check_output(["git", *args])


def prepare(seal_path, destination):
    spec = importlib.util.spec_from_file_location(
        "release_735_asset_verifier",
        Path(__file__).with_name("qualify-release-735-staging-assets.py"),
    )
    verifier = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(verifier)
    verifier.require(git("rev-parse", f"{CANDIDATE}^").decode().strip() == verifier.CANDIDATE,
                     "workspace candidate parent mismatch")
    verifier.require(git("rev-parse", f"{CANDIDATE}^{{tree}}").decode().strip() == CANDIDATE_TREE,
                     "workspace candidate tree mismatch")
    changes = git("diff", "--no-renames", "--name-status", verifier.CANDIDATE, CANDIDATE, "--", "public")
    expected = {f"M\tpublic/{path}" for path in ASSET_PATHS}
    verifier.require(set(changes.decode().splitlines()) == expected, "unexpected public asset scope")

    sealed = verifier.read_seal(seal_path)
    updated = dict(sealed)
    for path in sorted(ASSET_PATHS):
        verifier.require(sealed[path] == git("show", f"{verifier.CANDIDATE}:public/{path}"),
                         f"baseline does not match sealed asset: {path}")
        updated[path] = git("show", f"{CANDIDATE}:public/{path}")
    verifier.require(updated.keys() == sealed.keys(), "asset inventory changed")
    verifier.require({p for p in updated if updated[p] != sealed[p]} == ASSET_PATHS,
                     "prepared asset delta mismatch")

    destination.mkdir(mode=0o700)
    for name, data in updated.items():
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    prepared = {p.relative_to(destination).as_posix(): p.read_bytes()
                for p in destination.rglob("*") if p.is_file()}
    verifier.require(prepared == updated, "prepared asset readback mismatch")
    print(json.dumps({
        "baseline": verifier.CANDIDATE,
        "candidate": CANDIDATE,
        "publicFiles": len(prepared),
        "modifiedAssets": sorted(ASSET_PATHS),
        "publicTreeSha256": verifier.tree_digest(prepared),
    }, sort_keys=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("seal", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        prepare(args.seal, args.destination)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"Workspace staging assets rejected: {error}", file=sys.stderr)
        raise SystemExit(1) from error
