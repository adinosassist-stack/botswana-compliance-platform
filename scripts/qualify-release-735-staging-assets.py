"""Offline-only proof that sealed Release 735 public bytes fit current guarded staging.

This deliberately never loads executable files from the production seal, modifies
a tracked profile, deploys a Worker, or treats the result as hosted acceptance.
"""
import argparse
import copy
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import stat
import subprocess
import tempfile
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = "efff98eaeaff7d517cfe2aac60ae974774663344"
SOURCE = "0f0d4c2f422739f5839d0609621b9b1f83c2b2ee"
TREE = "516bb6c7349ed2ade794e5a3a24c43115094e781"
RUN = "51673596120"
OUTER = "545177d081ca1b7351132c6c58fb0fec768ef2293f7e704360d36e3a879cd97b"
INNER = "b1d561ab13a92f42ee988329edd537253b53b9488f8bdf2b5db941f8bfcdb9da"
PUBLIC_TREE = "4f7a1f72146afff4d8c3b97edf5c55ae7079c6f38bb675346b62e0cef83303df"
PUBLIC_COUNT = 303
WORKSPACE = "bw-dock-research-workspace-staging"
BACKEND = "bw-dock-private-ai-staging"
DATABASE = [{"binding": "DB", "database_name": "bw-dock-hosted-synthetic-staging",
             "database_id": "c63255cf-c589-4f6b-99c7-2d2e437566b5"}]
WRAPPER = ROOT / "cloudflare/src/general-ai-dock-workspace-staging-worker.js"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def public_assets(archive):
    names = archive.namelist()
    require(len(names) == len(set(names)), "duplicate archive member")
    assets = {}
    folded = set()
    for row in archive.infolist():
        if not row.filename.startswith("public/"):
            continue
        name = row.filename[len("public/"):]
        path = PurePosixPath(name)
        require(name and path.as_posix() == name and not path.is_absolute()
                and ".." not in path.parts and "\\" not in name
                and (not any(p.startswith(".") for p in path.parts)
                     or name in (".assetsignore", ".well-known/security.txt")),
                "unsafe public member")
        require(stat.S_IFMT(row.external_attr >> 16) == stat.S_IFREG and not row.is_dir(),
                "nonregular public member")
        require(name.casefold() not in folded, "colliding public member")
        folded.add(name.casefold())
        assets[name] = archive.read(row)
    return assets


def tree_digest(assets):
    records = {name: sha(body) for name, body in assets.items()}
    return sha(json.dumps(records, sort_keys=True, separators=(",", ":")).encode())


def read_seal(path):
    raw = path.read_bytes()
    require(sha(raw) == OUTER, "outer digest mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as outer:
        require(len(outer.namelist()) == len(set(outer.namelist())) and outer.testzip() is None,
                "outer archive invalid")
        evidence = json.loads(outer.read("_temp/website-735-evidence.json"))
        require((evidence["releaseCandidate"], evidence["sourceCandidate"], evidence["releaseTree"],
                 evidence["workflow"]["GITHUB_RUN_ID"], evidence["workflow"]["GITHUB_RUN_ATTEMPT"]) ==
                (CANDIDATE, SOURCE, TREE, RUN, "1"), "seal provenance mismatch")
        members = [n for n in outer.namelist() if n.endswith("RELEASE_SEALED.zip")]
        require(len(members) == 1, "ambiguous inner archive")
        inner_bytes = outer.read(members[0])
        require(sha(inner_bytes) == INNER == evidence["archive"]["sha256"]
                == outer.read(members[0] + ".sha256").decode().split()[0], "inner digest mismatch")
        with zipfile.ZipFile(io.BytesIO(inner_bytes)) as inner:
            require(inner.testzip() is None, "inner archive invalid")
            require(json.loads(inner.read("release/production.json")) ==
                    {"schema": 1, "release": "production", "sequence": 735, "sourceSha": SOURCE},
                    "release manifest mismatch")
            assets = public_assets(inner)
    require(len(assets) == PUBLIC_COUNT and tree_digest(assets) == PUBLIC_TREE, "public tree mismatch")
    return assets


def generated_profile(mode, role, seed):
    require(role == "workspace" and mode in ("document", "voice"), "unsupported profile")
    deadline = int(time.time() * 1000) + 300000
    args = ["python3", str(ROOT / "scripts/build-dock-staging-research-config.py"),
            role, f"{seed:032x}", "--access-team-origin", "https://synthetic-offline.cloudflareaccess.com",
            "--access-audience", "a" * 64]
    if mode == "document":
        args += ["--document-exports", "--hosted-document-browser", "--document-window-deadline", str(deadline)]
    else:
        args += ["--voice"]
    profile = json.loads(subprocess.check_output(args, cwd=ROOT, env={"PATH": os.environ["PATH"]},
                                                   timeout=30))
    if mode == "voice":
        profile["vars"].update(DOCK_STAGING_VOICE_WINDOW_DEADLINE=str(deadline),
                               THEBE_LIVE_VOICE_MAX_SESSION_SECONDS="60",
                               THEBE_LIVE_VOICE_MAX_STARTS_PER_HOUR="1",
                               THEBE_LIVE_VOICE_MAX_USER_STARTS_PER_HOUR="1")
    return profile


def overlay_profile(profile, assets_path, mode):
    require(profile["name"] == WORKSPACE and Path(profile["main"]) == WRAPPER
            and profile["d1_databases"] == DATABASE
            and profile["services"] == [{"binding": "STAGING_AI", "service": BACKEND}]
            and all(profile.get(k) is False for k in ("workers_dev", "preview_urls", "keep_vars"))
            and not any(k in profile for k in ("route", "routes", "env", "triggers", "r2_buckets", "ai"))
            and profile["assets"] == {"directory": str(ROOT / "public"), "binding": "ASSETS",
                                      "run_worker_first": True}, "unsafe staging profile")
    vars = profile["vars"]
    require(vars["APP_ENV"] == "staging" and vars["DOCK_STAGING_WORKSPACE_ORIGIN"] == "https://dock-staging.thebedesk.com"
            and vars["REGISTRATION_MODE"] == "hold"
            and vars["PAYMENT_PROVIDER"] == "none" and vars["AI_FEATURES_DEFAULT"] == "off"
            and vars["AGENT_BOUNDED_TASK_EXECUTION_ENABLED"] == "0"
            and all(vars[k] == "false" for k in ("THEBE_INTERNAL_AUTONOMY_ENABLED", "THEBE_MARKETING_VOICE_ENABLED",
                                                "THEBE_GPT_LIVE_PREVIEW_ENABLED"))
            and vars["DOCK_STAGING_ADMISSION_ENABLED"] == "true", "unsafe staging flags")
    now = int(time.time() * 1000)
    key = "DOCK_DOCUMENT_WINDOW_DEADLINE" if mode == "document" else "DOCK_STAGING_VOICE_WINDOW_DEADLINE"
    deadline = vars.get(key, "")
    require(isinstance(deadline, str) and len(deadline) == 13 and deadline.isascii() and deadline.isdigit()
            and now < int(deadline) <= now + 600000, "missing bounded admission deadline")
    if mode == "document":
        require(vars["DOCK_STAGING_PROVIDER"] == "openai-document" and vars["THEBE_LIVE_VOICE_ENABLED"] == "false",
                "unsafe document profile")
    else:
        require(mode == "voice" and vars["THEBE_LIVE_VOICE_ENABLED"] == "true"
                and vars["THEBE_LIVE_VOICE_MAX_SESSION_SECONDS"] == "60"
                and vars["THEBE_LIVE_VOICE_MAX_STARTS_PER_HOUR"] == "1"
                and vars["THEBE_LIVE_VOICE_MAX_USER_STARTS_PER_HOUR"] == "1", "unsafe voice profile")
    result = copy.deepcopy(profile)
    result["assets"]["directory"] = str(assets_path.resolve())
    return result


def qualify(archive):
    assets = read_seal(archive)
    with tempfile.TemporaryDirectory(prefix="release735-staging-offline-") as temp:
        directory = Path(temp)
        public = directory / "public"
        public.mkdir()
        for name, body in assets.items():
            target = public / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(body)
        env = {"PATH": os.environ["PATH"], "HOME": temp, "CI": "true", "WRANGLER_SEND_METRICS": "false"}
        for lane in ("document", "voice", "native-voice"):
            mode = "voice" if lane == "native-voice" else lane
            profile = overlay_profile(generated_profile(mode, "workspace", 0x1234), public, mode)
            if lane == "native-voice":
                profile["vars"]["DOCK_VOICE_WINDOW_NATIVE"] = "true"
            config = directory / f"{lane}.json"
            config.write_text(json.dumps(profile))
            secrets = {"SESSION_SECRET": "offline-placeholder"}
            if mode == "document":
                secrets.update({key: "offline-placeholder" for key in ("DOCK_DOCUMENT_WINDOW_INVITATION",
                    "DOCK_DOCUMENT_WINDOW_CONTROL", "DOCK_DOCUMENT_WINDOW_SESSION_HASH", "DOCK_DOCUMENT_WINDOW_CSRF")})
                secrets["DOCK_DOCUMENT_WINDOW_TESTER_EMAIL"] = "offline@example.invalid"
            else:
                secrets["OPENAI_API_KEY"] = "offline-placeholder"
            if lane == "native-voice":
                secrets.update(DOCK_VOICE_WINDOW_CONTROL="a"*64, DOCK_VOICE_WINDOW_SESSION_HASH="b"*64,
                               DOCK_VOICE_WINDOW_CSRF="c"*64)
            secret_file = directory / f"{lane}-secrets.json"
            secret_file.write_text(json.dumps(secrets))
            output = directory / f"{lane}-bundle"
            completed = subprocess.run(["node", str(ROOT / "node_modules/wrangler/bin/wrangler.js"), "versions",
                 "upload", "--dry-run", "--config", str(config), "--secrets-file", str(secret_file),
                 "--outdir", str(output)], cwd=ROOT, env=env, capture_output=True, text=True, timeout=120)
            require(completed.returncode == 0 and "--dry-run: exiting now." in completed.stdout
                    and output.is_dir() and any(p.suffix in (".js", ".mjs") for p in output.iterdir()),
                    f"{lane} offline bundle failed")
            require(tree_digest({p.relative_to(public).as_posix(): p.read_bytes()
                                  for p in public.rglob("*") if p.is_file()}) == PUBLIC_TREE,
                    "public tree changed during bundle")
            print(json.dumps({"phase": "release_735_sealed_assets_staging_dry_run", "mode": lane,
                              "releaseCandidate": CANDIDATE, "sealRun": RUN, "publicFiles": len(assets),
                              "publicTreeSha256": PUBLIC_TREE, "stagingWrapperSha256": sha(WRAPPER.read_bytes()),
                              "hostedAcceptance": False}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("seal", type=Path)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--prepare-assets", type=Path, help="Extract only verified public files into a new directory")
    group.add_argument("--verify-assets", type=Path, help="Check the prepared public tree before staging upload")
    args = parser.parse_args()
    if args.verify_assets is not None:
        assets = read_seal(args.seal)
        root = args.verify_assets
        require(root.is_dir() and not root.is_symlink(), "prepared public directory invalid")
        paths = list(root.rglob("*"))
        require(not any(p.is_symlink() or not (p.is_dir() or p.is_file()) for p in paths), "unsafe prepared member")
        require({p.relative_to(root).as_posix(): p.read_bytes() for p in paths if p.is_file()} == assets,
                "prepared public tree mismatch")
    elif args.prepare_assets is None:
        qualify(args.seal)
    else:
        assets = read_seal(args.seal)
        destination = args.prepare_assets
        destination.mkdir(mode=0o700)
        for name, body in assets.items():
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(body)
        require(tree_digest({p.relative_to(destination).as_posix(): p.read_bytes()
                             for p in destination.rglob("*") if p.is_file()}) == PUBLIC_TREE,
                "prepared public tree mismatch")
        print(json.dumps({"phase": "release_735_sealed_assets_prepared", "publicFiles": len(assets),
                          "publicTreeSha256": PUBLIC_TREE, "releaseCandidate": CANDIDATE}))
