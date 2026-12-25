"""Prune managed releases, merged branches and obsolete build outputs."""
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
    return {f"AutoMsg-Lite-{v}-linux-arm64.tar.gz", f"AutoMsg-Lite-{v}-hot.json"} <= names
def owned(r):
    tag = r["tag_name"]
    return version(tag) is not None and not r["draft"] and r["prerelease"] == tag.endswith("-preview") and (r["name"] or "").startswith("AutoMsg ")
def release_plan(releases, current_tag, latest_tag=None):
    current = next((r for r in releases if r["tag_name"] == current_tag), None)
    if not current or not owned(current) or not complete(current):
        raise RuntimeError("Current release is incomplete; no cleanup.")
    candidates = [r for r in releases if owned(r)]
    keep = {current_tag, latest_tag}
    incomplete = [r["tag_name"] for r in candidates if not complete(r)]
    keep.update(incomplete)
    # Never retire stable builds on the strength of a preview.
    if current["prerelease"]:
        keep.update(r["tag_name"] for r in candidates if not r["prerelease"])
    # A publication that starts while cleanup runs must not be pruned.
    keep.update(r["tag_name"] for r in candidates if version(r["tag_name"]) >= version(current_tag))
    return [r["tag_name"] for r in candidates if r["tag_name"] not in keep], incomplete

def main():
    releases = pages("releases?per_page=100")
    stable = any(owned(r) and not r["prerelease"] for r in releases)
    latest = api("releases/latest")["tag_name"] if stable else None
    remove, incomplete = release_plan(releases, CURRENT, latest)
    for tag in incomplete:
        print("Preserve incomplete managed release:", tag, flush=True)
    for tag in remove:
        # Recheck the replacement after publication before pruning each older tag.
        current = api("releases/tags/" + urllib.parse.quote(CURRENT, safe=""))
        if current["tag_name"] != CURRENT or not owned(current) or not complete(current):
            raise RuntimeError("Replacement release unavailable; stopping cleanup.")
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
        print("Remove merged development branch:", name, flush=True)
        gh("api","-X","DELETE",f"repos/{REPO}/git/refs/heads/{urllib.parse.quote(name,safe='/')}")

def same_head(pr, name):
    head = pr.get("head") or {}
    return (head.get("repo") or {}).get("full_name") == REPO and head.get("ref") == name

def removable_branch(branch, merged, opened):
    name = branch["name"]
    if branch["protected"] or not name.startswith(("automsg/", "feat/", "fix/")):
        return False
    if any(same_head(p, name) for p in opened):
        return False
    # The API query is restricted to PRs targeting main. Require an exact
    # merged tip, including for squash merges. Never infer supersession.
    return any(p.get("merged_at") and same_head(p, name)
               and p["head"]["sha"] == branch["commit"]["sha"] for p in merged)

def build_artifact(artifact):
    return artifact.get("name") == "linux-lite-build" and not artifact.get("expired")

def artifact_eligible(artifact, run, repo_id, protected, now):
    source = artifact.get("workflow_run") or {}
    if not build_artifact(artifact):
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
        if (build_artifact(a)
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
