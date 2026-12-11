"""Only prune complete AutoMsg releases; never remove unknown tags or unmerged branches."""
import json, os, re, subprocess, urllib.parse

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
    # Native-only releases have a distinct title and must contain both platforms.
    if (r["name"] or "").startswith("AutoMsg Lite "):
        required = {f"AutoMsg-Lite-{v}-mac-arm64.zip", f"AutoMsg-Lite-{v}-win-x64.zip", f"AutoMsg-Lite-{v}-hot.json"}
        return required <= names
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
def main():
    releases = pages("releases?per_page=100")
    current = next((r for r in releases if r["tag_name"] == CURRENT), None)
    if not current or not owned(current) or not complete(current):
        raise RuntimeError("Current release is incomplete; no cleanup.")
    candidates = [r for r in releases if owned(r)]
    # Refuse deletion when any managed release is incomplete, so a damaged
    # release cannot cause valid fallback packages to be removed.
    if any(not complete(r) for r in candidates):
        raise RuntimeError("Incomplete managed release; no cleanup.")
    keep = {CURRENT}
    for preview, retain in [(False, 4), (True, 2)]:
        group = sorted((r for r in candidates if r["prerelease"] == preview), key=lambda r:version(r["tag_name"]), reverse=True)
        keep.update(r["tag_name"] for r in group[:retain])
    stable = [r for r in candidates if not r["prerelease"]]
    if stable:
        latest = api("releases/latest")
        keep.add(latest["tag_name"])
    for r in candidates:
        if r["tag_name"] not in keep:
            print("Remove managed release and tag:", r["tag_name"], flush=True)
            gh("release","delete",r["tag_name"],"--repo",REPO,"--yes","--cleanup-tag")
    branches = pages("branches?per_page=100")
    merged = pages("pulls?state=closed&base=main&per_page=100")
    for b in branches:
        name = b["name"]
        if not name.startswith("automsg/") or b["protected"]:
            continue
        if any(p.get("merged_at") and p["head"].get("repo") and p["head"]["repo"]["full_name"] == REPO and p["head"]["ref"] == name and p["head"]["sha"] == b["commit"]["sha"] for p in merged):
            ref = "git/ref/heads/" + urllib.parse.quote(name, safe="/")
            if api(ref)["object"]["sha"] != b["commit"]["sha"]:
                continue
            print("Remove merged development branch:", name, flush=True)
            gh("api","-X","DELETE",f"repos/{REPO}/git/refs/heads/{urllib.parse.quote(name,safe='/')}")
if __name__ == "__main__":
    main()
