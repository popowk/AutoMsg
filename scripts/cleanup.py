"""Prune managed releases, verified superseded branches and obsolete build outputs."""
import json, os, re, subprocess, urllib.parse
from datetime import datetime, timedelta, timezone

REPO = os.environ["GITHUB_REPOSITORY"]
CURRENT = os.environ["CURRENT_TAG"]

def gh(*args):
    return subprocess.check_output(["gh", *args], text=True)
def api(path, *args):
    return json.loads(gh("api", f"repos/{REPO}/{path}", *args))
def pages(path):
    # --slurp produces an array of API pages.
    return [x for page in api(path, "--paginate", "--slurp") for x in page]
def version(tag):
    m = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)(-preview)?", tag)
    return tuple(map(int, m.group(1,2,3))) if m else None
def complete(r):
    v = r["tag_name"].removesuffix("-preview")[1:]
    names = {a["name"] for a in r["assets"] if a["size"] > 0 and a["state"] == "uploaded"}
    # Branding is independent of the backwards-compatible native asset names.
    # Any native asset requires the full native trio; never mistake a partial
    # native release for a valid legacy package.
    native = {f"AutoMsg-Lite-{v}-mac-arm64.zip", f"AutoMsg-Lite-{v}-win-x64.zip", f"AutoMsg-Lite-{v}-hot.json"}
    linux = f"AutoMsg-Lite-{v}-linux-arm64.tar.gz"
    if linux in names:
        return (native - {f"AutoMsg-Lite-{v}-win-x64.zip"} | {linux}) <= names
    if native & names or (r["name"] or "").startswith("AutoMsg Lite "):
        return native <= names
    # New packages are ARM64-only; keep legacy releases eligible for the
    # normal retention policy until a replacement has been published.
    mac_arch = "arm64" if f"AutoMsg-{v}-mac-arm64.dmg" in names else "universal"
    required = {f"AutoMsg-{v}-mac-{mac_arch}.dmg", f"AutoMsg-{v}-win-x64.exe"}
    if mac_arch == "arm64":
        required.add(f"AutoMsg-{v}-hot.json")
    if not r["prerelease"]:
        required |= {"latest.yml", "latest-mac.yml", f"AutoMsg-{v}-mac-{mac_arch}.zip"}
    return required <= names
def owned(r):
    tag = r["tag_name"]
    return version(tag) is not None and not r["draft"] and r["prerelease"] == tag.endswith("-preview") and (r["name"] or "").startswith("AutoMsg ")
def release_plan(releases, current_tag, latest_tag=None):
    current = next((r for r in releases if r["tag_name"] == current_tag), None)
    if not current or not owned(current) or not complete(current):
        raise RuntimeError("Current release is incomplete; no cleanup.")
    candidates = [r for r in releases if owned(r)]
    # An incomplete historical release is never deleted or counted as a
    # usable fallback. Retain the newest complete releases in each channel.
    keep = {current_tag, latest_tag}
    incomplete = [r["tag_name"] for r in candidates if not complete(r)]
    keep.update(incomplete)
    # Retired Windows installations can still obtain their original installers.
    if any(a["name"].endswith("-linux-arm64.tar.gz") for a in current["assets"]):
        keep.update(r["tag_name"] for r in candidates if any(a["name"].endswith(("-win-x64.zip", "-win-x64.exe")) for a in r["assets"]))
    for preview, retain in [(False, 4), (True, 2)]:
        group = sorted((r for r in candidates if r["prerelease"] == preview and complete(r)), key=lambda r:version(r["tag_name"]), reverse=True)
        keep.update(r["tag_name"] for r in group[:retain])
    # A publication that starts while cleanup runs must not be pruned.
    keep.update(r["tag_name"] for r in candidates if version(r["tag_name"]) >= version(current_tag))
    return [r["tag_name"] for r in candidates if r["tag_name"] not in keep], incomplete

# Reviewed supersessions: old PR number, exact closed head, replacement PRs.
# Never infer permission to delete from editable PR descriptions.
SUPERSEDED = {
    33: ("f45c2b4706d4508ede55f1a1cb92a2ec7342e428", (34,)),
    37: ("c62428bc653a4f5ba0eff4bf7db867ba370291c9", (39,)),
    48: ("13b1aacb74b47a4b14f5a8e3e7094ee9c107e8a2", (50, 51)),
    58: ("f83465a7e7a4359cfaa140dfc903cea2efcb9e7a", (62,)),
    60: ("3764a4074b858e18f9848f88fe1e5300f82248ae", (62,)),
    68: ("6abb3b24271ef39b5cdcd1c3de16c6e0d5b553a3", (71,)),
    69: ("132fc0963d55fc39ef1b3d299564f9b28ada59ab", (71,)),
    70: ("fcbc80c20ebc53e6ea76644243f3725c59bb63cb", (71,)),
    72: ("005ee5f6103cebcc698b768b40f373daad810ed1", (81,)),
    73: ("17b0df217817a0bc1383ce67a8afeaf93464c314", (81,)),
    74: ("134a61ab75fa173ff16d36eebc25c4ad460447a3", (81,)),
    75: ("20457f393139b8465b972b35fe82ed5c2501f22e", (81,)),
    76: ("43bcda58620265cffb11580ea028f64240c8cd3c", (81,)),
    78: ("33c5665c6c91ac1de2e1370588b8e5be76ebd3d4", (81,)),
    114: ("051b12a89810e610330a72f1f5afde24a6308a33", (116,)),
    115: ("4395599d90df1993bee59e75fd15a0f70abf6a18", (116,)),
    # Reviewed replacement PRs: keep the old branch if its tip has moved,
    # the replacement is not merged, or another PR still uses it.
    142: ("648ffb703aa4255a6810c44dc912460e6cfba1c6", (141,)),
    169: ("ad9be621e5ad4f63f2fc6e72ee3fef6b91311f95", (184,)),
    170: ("7cb92d382ebc5094546e17b0010de742a4f16d31", (172,)),
    171: ("763641600d7af7217c2dc08f37894a0899e38144", (172,)),
    176: ("29a38e2613d8904041e0c817cef38a3fe3bf8f84", (179,)),
    183: ("7c3975d0609bba23e84ebddf31a1a52c92e21e2d", (184,)),
    187: ("4ea3a91849367b2e99085b070f5bb22f53bbaaa1", (191,)),
    189: ("e76c201357c8b03a136545f1a0820f0e03a8df34", (193,)),
    190: ("124e61080ed4ae0fe647f0138a0df655907f018c", (193,)),
    200: ("ffb47cfa645544c74fa8a28c22a48e8c35a98004", (201,)),
    202: ("9f706c874d57376cc40a25701d7884cc9be1f56c", (209,)),
}

# Each reviewed branch was advanced by exactly one commit after its
# original PR was merged. #19 supersedes the experimental statistics plans
# and parity fixes; #41/#118 retire Electron, #117 retains package smoke tests.
# Pin both the original merged PR head and the inspected advanced tip.
REVIEWED_ADVANCED = {
    8: ("d3f57433ad0c2c730140671bb178414811d8eb52", "c1e182d0fff0e0997c426859d2bab3cac91b7b88", (41, 117, 118)),
    15: ("b2c236d8d8693e5b404cbb911a59347cdb7b216a", "8ab4506c7604b05a6170e886e955f26857c35004", (19,)),
    16: ("2eecbb90cfa421ae4a16df61714083305ded222f", "654699f5c811249de7b5b1781759c37aa3e368de", (19,)),
    17: ("532649d2e25651dddb5c68bc68ef9ad6403b6799", "4c5a8117849a980126989a2b246fe52b25e7cba9", (19,)),
    18: ("b22e5135a81fc37d8fb184cc044255a8ac4c153f", "77f09a763564d50318e5fff30fac94ce391e26fd", (19,)),
    152: ("bc5fcc28104c8cc05b22b5ec7f6590ecaa092acb", "7117716be6dc24c06c49ce766185e4d6981c70c8", (153, 154)),
}

# A reviewed staging alias has exactly the same tip as its merged PR.
# The alias itself need not have a PR; never prune an arbitrary unmerged branch.
MERGED_ALIASES = {
    "automsg/history-cursor-integration": ("cf3d13551a29df6aa96901aaf1457b12f300a9a8", 209),
}

# Reviewed detached staging branches whose final feature diff has been
# superseded by explicitly identified merged PRs. Unlike a same-tip alias,
# the old staging history is different. Never match by branch name alone.
# Translation audit: Azure adapter, enable watermark/ingest time, queue
# cancellation/recovery, retry, bilingual UI/webhooks and compact payload
# are present in main; later PRs extend rather than replace those features.
REVIEWED_SUPERSEDED_ALIASES = {
    "automsg/translation-stability": ("f7199dedba0fa1b19cb71336d938d0be45903556", (172, 173, 174, 177, 180, 195)),
}

def main():
    releases = pages("releases?per_page=100")
    stable = any(owned(r) and not r["prerelease"] for r in releases)
    latest = api("releases/latest")["tag_name"] if stable else None
    remove, incomplete = release_plan(releases, CURRENT, latest)
    for tag in incomplete:
        print("Preserve incomplete managed release:", tag, flush=True)
    for tag in remove:
        live = api("releases/tags/" + urllib.parse.quote(tag, safe=""))
        if not owned(live) or not complete(live) or live["tag_name"] != tag:
            print("Preserve changed release:", tag, flush=True)
            continue
        if not live["prerelease"] and api("releases/latest")["tag_name"] == tag:
            print("Preserve latest release:", tag, flush=True)
            continue
        print("Remove managed release and tag:", tag, flush=True)
        gh("release","delete",tag,"--repo",REPO,"--yes","--cleanup-tag")
    branches = pages("branches?per_page=100")
    merged = pages("pulls?state=closed&base=main&per_page=100")
    opened = pages("pulls?state=open&per_page=100")
    for b in branches:
        name = b["name"]
        if not removable_branch(b, merged, opened):
            continue
        ref = "git/ref/heads/" + urllib.parse.quote(name, safe="/")
        if api(ref)["object"]["sha"] != b["commit"]["sha"]:
            print("Preserve advanced branch:", name, flush=True)
            continue
        # Recheck open PRs before deleting; a branch may have been reused.
        live = pages("pulls?state=open&head=" + urllib.parse.quote(REPO.split("/")[0] + ":" + name, safe="") + "&per_page=100")
        if any(same_head(p, name) for p in live):
            continue
        print("Remove merged or verified superseded development branch:", name, flush=True)
        gh("api","-X","DELETE",f"repos/{REPO}/git/refs/heads/{urllib.parse.quote(name,safe='/')}")

def same_head(pr, name):
    head = pr.get("head") or {}
    return (head.get("repo") or {}).get("full_name") == REPO and head.get("ref") == name

def removable_branch(branch, merged, opened):
    name = branch["name"]
    if name == "main" or branch["protected"] or not name.startswith(("automsg/", "feat/")):
        return False
    if any(same_head(p, name) for p in opened):
        return False
    # Exact tested/merged commit only, including squash merges. Never delete
    # a branch that acquired additional commits after its PR was merged.
    sha = branch["commit"]["sha"]
    if any(p.get("merged_at") and same_head(p, name)
           and p["head"]["sha"] == sha for p in merged):
        return True
    by_number = {p.get("number"): p for p in merged}
    def verified(n):
        p = by_number.get(n, {})
        base = p.get("base") or {}
        return (p.get("state") == "closed" and bool(p.get("merged_at"))
                and base.get("ref") == "main" and (base.get("repo") or {}).get("full_name") == REPO
                and (p.get("head", {}).get("repo") or {}).get("full_name") == REPO)
    alias = MERGED_ALIASES.get(name)
    if alias:
        reviewed_sha, number = alias
        p = by_number.get(number, {})
        if sha == reviewed_sha and verified(number) and (p.get("head") or {}).get("sha") == sha:
            return True
    superseded_alias = REVIEWED_SUPERSEDED_ALIASES.get(name)
    if superseded_alias:
        reviewed_sha, replacements = superseded_alias
        if sha == reviewed_sha and replacements and all(verified(n) for n in replacements):
            return True
    for number, (original, tip, replacements) in REVIEWED_ADVANCED.items():
        old = by_number.get(number, {})
        if (sha == tip and same_head(old, name) and verified(number)
                and old["head"]["sha"] == original and all(verified(n) for n in replacements)):
            return True
    for number, (old_sha, replacements) in SUPERSEDED.items():
        old = by_number.get(number, {})
        if sha != old_sha or not same_head(old, name) or old["head"]["sha"] != sha or old.get("state") != "closed":
            continue
        if all(verified(n) for n in replacements):
            return True
    return False
# Historical build artifacts are not release assets. Only known build output
# names from this repository's completed build.yml runs are eligible.
BUILD_ARTIFACTS = {"dependency-lock", "mac-lite-build", "win-lite-build",
                   "mac-lite-experimental", "win-lite-experimental", "mac-build", "win-build"}

def artifact_eligible(artifact, run, repo_id, protected, now):
    source = artifact.get("workflow_run") or {}
    if artifact.get("name") not in BUILD_ARTIFACTS or artifact.get("expired"):
        return False
    if source.get("repository_id") != repo_id or source.get("head_repository_id") != repo_id:
        return False
    if source.get("head_sha") in protected or not source.get("head_sha"):
        return False
    if (source.get("id") != run.get("id") or source.get("head_sha") != run.get("head_sha")
            or run.get("path") != ".github/workflows/build.yml"
            or (run.get("repository") or {}).get("id") != repo_id
            or (run.get("head_repository") or {}).get("id") != repo_id
            or run.get("status") != "completed"):
        return False
    conclusion = run.get("conclusion")
    if conclusion not in {"success", "failure", "cancelled", "timed_out"}:
        return False
    try:
        created = datetime.fromisoformat(artifact["created_at"].replace("Z", "+00:00"))
        updated = datetime.fromisoformat(run["updated_at"].replace("Z", "+00:00"))
        age = now - max(created, updated)
    except (KeyError, TypeError, ValueError):
        return False
    # Completed obsolete builds (including failed/cancelled attempts)
    # are disposable once no release, live branch or open PR references
    # their commit. Workflow logs remain available for diagnosis.
    return age >= timedelta(0)

def cleanup_artifacts():
    repo_id = json.loads(gh("api", f"repos/{REPO}"))["id"]
    releases = pages("releases?per_page=100")
    # Protect all live branch tips, including work without an open PR.
    protected = {b["commit"]["sha"] for b in pages("branches?per_page=100")}
    protected.add(api("branches/main")["commit"]["sha"])
    for release in releases:
        target = release.get("target_commitish", "")
        # GitHub-generated Lite releases record the exact commit. For a
        # branch-targeted or unknown release, resolve its tag before pruning.
        if not re.fullmatch(r"[0-9a-f]{40}", target):
            try:
                obj = api("git/ref/tags/" + urllib.parse.quote(release["tag_name"], safe=""))["object"]
                target = obj["sha"]
                if obj.get("type") != "commit" or not re.fullmatch(r"[0-9a-f]{40}", target):
                    raise ValueError("unknown tag target")
            except (subprocess.CalledProcessError, KeyError, ValueError):
                print("Cannot verify release target; preserve all build artifacts.", flush=True)
                return
        protected.add(target)
    protected.update(p["head"]["sha"] for p in pages("pulls?state=open&per_page=100") if p.get("head"))
    rows = [a for page in api("actions/artifacts?per_page=100", "--paginate", "--slurp")
            for a in page.get("artifacts", [])]
    now = datetime.now(timezone.utc)
    removed = bytes_removed = 0
    groups = {}
    for a in rows:
        source = a.get("workflow_run") or {}
        if (a.get("name") in BUILD_ARTIFACTS and not a.get("expired")
                and source.get("repository_id") == repo_id
                and source.get("head_repository_id") == repo_id
                and source.get("head_sha") not in protected and source.get("id")):
            groups.setdefault(source["id"], []).append(a)
    for run_id, artifacts in groups.items():
        try:
            run = api(f"actions/runs/{run_id}")
            eligible = [a for a in artifacts if artifact_eligible(a, run, repo_id, protected, now)]
            if not eligible:
                continue
            # Recheck the run and current main before deleting a group; do
            # not remove files needed by a newly queued retry/publication.
            live = api(f"actions/runs/{run_id}")
            if live.get("run_attempt") != run.get("run_attempt") or live.get("status") != "completed":
                continue
            live_protected = protected | {api("branches/main")["commit"]["sha"]}
            live_protected.update(b["commit"]["sha"] for b in pages("branches?per_page=100"))
            # A branch can be reopened or reused while cleanup is running.
            branch = live.get("head_branch")
            if branch and branch != "main":
                live_prs = pages("pulls?state=open&head=" + urllib.parse.quote(REPO.split("/")[0] + ":" + branch, safe="") + "&per_page=100")
                if any(same_head(pr, branch) for pr in live_prs):
                    continue
            for a in eligible:
                if not artifact_eligible(a, live, repo_id, live_protected, now):
                    continue
                gh("api", "-X", "DELETE", f"repos/{REPO}/actions/artifacts/{a['id']}")
                removed += 1
                bytes_removed += a.get("size_in_bytes", 0)
        except subprocess.CalledProcessError:
            print("Preserve remaining artifacts for run:", run_id, flush=True)
    print(f"Removed {removed} historical build artifacts ({bytes_removed / 1024**3:.2f} GiB)", flush=True)

if __name__ == "__main__":
    import sys
    if sys.argv[1:] == ["--artifacts-only"]:
        cleanup_artifacts()
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit("Unknown cleanup mode")
