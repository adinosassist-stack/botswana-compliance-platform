"""Read-only exact-seal preparation; deliberately never upload or run a hosted rehearsal."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import stat
import subprocess
import zipfile

CANDIDATE = "d1cfc3dcc9b359cd89998620e508e38c61536dd0"
SOURCE = "9bf87cbb89d86669ea7d3f636708022096cbba26"
TREE = "e30880ba0317599b2c77591fe35445098dfd9c43"
WORKFLOW = "38f118e2ecfead90fd3fb06e94ab173c693f291d"
RUN = 53047882424
ARTIFACT = 18363859014
OUTER = "dd836b4ea5761a54aedf1623a0923f9c557fc14c20d0bd5a24260045c6bd21a3"
INNER = "c56023684c2c6bd6cbd2b62c544102e4e03dd5cf7bb6b9ea3c67cc59500bcbf4"
RECEIPT = "ae8da231e2a9a3494fd3d5361184ebc162cb9a0cbd73616f2f69c340f9616be2"
PROVENANCE = "ebfbc5528f706cfd5dff0acea317f6381a6cafabd89ac314c61813a822521ee3"
PUBLIC_TREE = "aad72559312d5ebb17aff3f8d932241cab5b4d786111274990b9c0e328c8533e"
NAME = "THEBE_DESK_V81_RECOVERY_R1_121101_RELEASE_SEALED.zip"
GENERATED = {"audit-report.json", "bf07-evidence.json", "bf07-provenance.json"}
REPO = "adinosassist-stack/botswana-compliance-platform"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def regular_files(z):
    seen = set()
    result = {}
    for item in z.infolist():
        name = item.filename
        path = PurePosixPath(name)
        require(name and path.as_posix() == name and not path.is_absolute()
                and ".." not in path.parts and "\\" not in name and ":" not in name
                and not item.is_dir() and stat.S_IFMT(item.external_attr >> 16) == stat.S_IFREG,
                "unsafe archive entry")
        require(name.casefold() not in seen, "duplicate or colliding archive entry")
        seen.add(name.casefold())
        result[name] = z.read(item)
    require(z.testzip() is None, "archive CRC failure")
    return result


def read_seal(path):
    raw = Path(path).read_bytes()
    require(sha(raw) == OUTER, "outer digest mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        outer = regular_files(z)
    require(set(outer) == {"dist/" + NAME, "dist/" + NAME + ".sha256",
        "dist/bf07-verification/release-provenance.json",
        "_temp/launch-batch-747-evidence.json", "_temp/launch-batch-747-full-audit.json"},
        "unexpected outer inventory")
    inner, side = outer["dist/" + NAME], outer["dist/" + NAME + ".sha256"]
    rec_bytes = outer["_temp/launch-batch-747-evidence.json"]
    proof_bytes = outer["dist/bf07-verification/release-provenance.json"]
    require(sha(inner) == INNER and side.decode().split() == [INNER, NAME],
            "inner digest or sidecar mismatch")
    require(sha(rec_bytes) == RECEIPT and sha(proof_bytes) == PROVENANCE, "receipt or provenance byte mismatch")
    rec, proof = json.loads(rec_bytes), json.loads(proof_bytes)
    require((rec["releaseCandidate"], rec["sourceCandidate"], rec["releaseTree"], rec["qualificationRun"])
            == (CANDIDATE, SOURCE, TREE, RUN), "candidate identity mismatch")
    require(rec["archive"] == {"sha256": INNER, "sidecarSha256": sha(side), "name": NAME}
            and rec["bf07ReleaseProvenanceSha256"] == PROVENANCE, "receipt archive mismatch")
    require(rec["baseline"] == "f7744a0d7f95c0f25ff03cd698e29a6b4e8c020f"
            and rec["preparationRun"] == 53031931269 and rec["preparationArtifact"] == 18357149441
            and rec["sourceReviewComment"] == 8266322782 and rec["reviewPullRequests"] == [3467,3468,3469]
            and rec["liveProviderAcceptance"] == rec["hostedVisualAcceptance"] == "not_run", "receipt scope mismatch")
    require(proof["exactArchiveVerified"] is True and proof["source"] == {
        "repository": REPO, "commit": WORKFLOW, "ref": "refs/heads/main",
        "runId": str(RUN), "runAttempt": "1"} and proof["sealedArchiveSha256"] == INNER
        and proof["sealedSidecarSha256"] == sha(side), "BF-07 provenance mismatch")
    with zipfile.ZipFile(io.BytesIO(inner)) as z:
        files = regular_files(z)
    require(len(files) == 3666, "unexpected inner inventory")
    require(proof["evidenceSha256"] == sha(files["bf07-evidence.json"])
            and proof["embeddedProvenanceSha256"] == sha(files["bf07-provenance.json"]), "embedded proof mismatch")
    require(json.loads(files["release/production.json"]) == {
        "schema": 1, "release": "production", "sequence": 747, "sourceSha": SOURCE}, "release manifest mismatch")
    scope = rec["files"]
    require(len(scope) == len({f["path"] for f in scope}) == 70
            and sum(f["status"] == "A" for f in scope) == 38
            and sum(f["status"] == "M" for f in scope) == 32, "scope mismatch")
    require(all(sha(files[f["path"]]) == f["sha256"] for f in scope), "reviewed source bytes mismatch")
    full = outer["_temp/launch-batch-747-full-audit.json"]
    require(sha(full) == rec["fullAuditSha256"], "audit digest mismatch")
    for audit in (json.loads(full), json.loads(files["audit-report.json"])):
        require(audit["vulnerabilities"] == {} and audit["metadata"]["vulnerabilities"]["total"] == 0,
                "nonzero security findings")
    public = {name[7:]: sha(data) for name,data in files.items() if name.startswith("public/")}
    require(len(public) == 307 and sha(json.dumps(public,sort_keys=True,separators=(",",":")).encode())
            == PUBLIC_TREE, "public tree mismatch")
    return files


def verify_checkout(root, files):
    root = Path(root)
    def git(*args):
        return subprocess.check_output(["git", "-C", str(root), *args])
    require(git("rev-parse", "HEAD").decode().strip() == CANDIDATE
            and git("rev-parse", "HEAD^{tree}").decode().strip() == TREE, "candidate checkout identity mismatch")
    subprocess.run(["git","-C",str(root),"diff","--exit-code","HEAD"],check=True)
    tracked = set(git("ls-files","-z").decode().split("\0")) - {""}
    for name, data in files.items():
        if name in GENERATED:
            continue
        target = root / name
        require(name in tracked and target.is_file() and not target.is_symlink()
                and sha(target.read_bytes()) == sha(data), "checkout bytes mismatch: " + name)
    require({n for n in tracked if n.startswith("public/")} == {n for n in files if n.startswith("public/")},
            "public checkout inventory mismatch")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("seal", type=Path)
    parser.add_argument("--candidate", type=Path, required=True)
    args = parser.parse_args()
    files = read_seal(args.seal)
    verify_checkout(args.candidate, files)
    print(json.dumps({"phase":"release_747_hosted_acceptance_preparation", "releaseCandidate":CANDIDATE,
        "sealRun":RUN, "sealArtifact":ARTIFACT, "sealedFiles":len(files), "publicFiles":307,
        "publicTreeSha256":PUBLIC_TREE, "hostedAcceptance":False, "providerAcceptance":False,
        "productionChanges":False}, sort_keys=True))
