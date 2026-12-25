"""Regression tests for automated release and development branch cleanup."""
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

with patch.dict(os.environ, {"GITHUB_REPOSITORY": "owner/repo", "CURRENT_TAG": "v1.2.3-preview"}):
    spec = importlib.util.spec_from_file_location("cleanup", Path(__file__).resolve().parents[1] / "scripts" / "cleanup.py")
    cleanup = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cleanup)

def branch(name="automsg/example", sha="abc", protected=False):
    return {"name": name, "commit": {"sha": sha}, "protected": protected}

def pr(name="automsg/example", sha="abc", merged=True, repo="owner/repo"):
    return {"merged_at": "2026-01-01T00:00:00Z" if merged else None,
            "head": {"ref": name, "sha": sha, "repo": {"full_name": repo}}}

class CleanupTests(unittest.TestCase):
    def test_exact_merged_development_branch(self):
        self.assertTrue(cleanup.removable_branch(branch(), [pr()], []))
        self.assertTrue(cleanup.removable_branch(branch("feat/editor"), [pr("feat/editor")], []))

    def test_protect_new_commits_and_open_pr(self):
        self.assertFalse(cleanup.removable_branch(branch(sha="new"), [pr()], []))
        self.assertFalse(cleanup.removable_branch(branch(), [pr()], [pr(merged=False)]))
        self.assertFalse(cleanup.removable_branch(branch(), [pr(merged=False)], []))

    def test_protect_main_unknown_protected_and_fork_branches(self):
        for name in ("main", "personal/work", "release/v1"):
            self.assertFalse(cleanup.removable_branch(branch(name), [pr(name)], []))
        self.assertFalse(cleanup.removable_branch(branch(protected=True), [pr()], []))
        self.assertFalse(cleanup.removable_branch(branch(), [pr(repo="fork/repo")], []))

    def test_reviewed_superseded_branch_requires_exact_head_and_all_merged_replacements(self):
        old = {**pr("automsg/example", sha="old", merged=False), "number": 5, "state": "closed"}
        replacement = {**pr("automsg/new"), "number": 6, "state": "closed",
                       "base": {"ref": "main", "repo": {"full_name": "owner/repo"}}}
        replacement2 = {**replacement, "number": 7}
        with patch.object(cleanup, "SUPERSEDED", {5: ("old", (6, 7))}):
            self.assertTrue(cleanup.removable_branch(branch(sha="old"), [old, replacement, replacement2], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="new"), [old, replacement, replacement2], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="old"), [old, replacement], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="old"), [old, replacement, {**replacement2, "merged_at": None}], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="old"), [old, replacement, replacement2], [pr(merged=False)]))
            self.assertFalse(cleanup.removable_branch(branch(sha="old"), [old, replacement, {**replacement2, "base": {"ref": "other", "repo": {"full_name": "owner/repo"}}}], []))

    def test_reviewed_advanced_branch_requires_original_merge_and_exact_tip(self):
        def merged(n, name, sha):
            return {**pr(name, sha=sha), "number": n, "state": "closed",
                    "base": {"ref": "main", "repo": {"full_name": "owner/repo"}}}
        old = merged(5, "automsg/example", "original")
        new = merged(6, "automsg/replacement", "replacement")
        with patch.object(cleanup, "REVIEWED_ADVANCED", {5: ("original", "reviewed", (6,))}):
            self.assertTrue(cleanup.removable_branch(branch(sha="reviewed"), [old, new], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="later"), [old, new], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="reviewed"), [old], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="reviewed"), [{**old, "merged_at": None}, new], []))
            self.assertFalse(cleanup.removable_branch(branch(sha="reviewed"), [old, new], [pr(merged=False)]))
            self.assertFalse(cleanup.removable_branch(branch(sha="reviewed", protected=True), [old, new], []))

    def test_reviewed_staging_alias_requires_exact_merged_head(self):
        name = "automsg/history-cursor-integration"
        head = "cf3d13551a29df6aa96901aaf1457b12f300a9a8"
        replacement = {**pr("automsg/history-cursor-rebased", sha=head), "number": 209,
                       "state": "closed", "base": {"ref": "main", "repo": {"full_name": "owner/repo"}}}
        self.assertTrue(cleanup.removable_branch(branch(name, sha=head), [replacement], []))
        self.assertFalse(cleanup.removable_branch(branch(name, sha="new"), [replacement], []))
        self.assertFalse(cleanup.removable_branch(branch(name, sha=head), [{**replacement, "merged_at": None}], []))
        self.assertFalse(cleanup.removable_branch(branch(name, sha=head), [{**replacement, "head": {**replacement["head"], "sha": "other"}}], []))
        self.assertFalse(cleanup.removable_branch(branch(name, sha=head), [replacement], [pr(name, merged=False)]))
        self.assertFalse(cleanup.removable_branch(branch("automsg/unknown", sha=head), [replacement], []))

    def test_reviewed_translation_alias_requires_all_verified_replacements_and_unchanged_tip(self):
        name = "automsg/translation-stability"
        head, numbers = cleanup.REVIEWED_SUPERSEDED_ALIASES[name]
        replacements = [{**pr("automsg/replacement", sha=str(n)), "number": n,
                         "state": "closed", "base": {"ref": "main", "repo": {"full_name": "owner/repo"}}}
                        for n in numbers]
        self.assertTrue(cleanup.removable_branch(branch(name, sha=head), replacements, []))
        self.assertFalse(cleanup.removable_branch(branch(name, sha="advanced"), replacements, []))
        self.assertFalse(cleanup.removable_branch(branch(name, sha=head), replacements[:-1], []))
        self.assertFalse(cleanup.removable_branch(branch(name, sha=head), replacements, [pr(name, merged=False)]))
        self.assertFalse(cleanup.removable_branch(branch(name, sha=head, protected=True), replacements, []))
        self.assertFalse(cleanup.removable_branch(branch("automsg/unknown", sha=head), replacements, []))
        invalid = [{**replacements[0], "merged_at": None}, *replacements[1:]]
        self.assertFalse(cleanup.removable_branch(branch(name, sha=head), invalid, []))

    def test_linux_releases_preserve_retired_windows_installers(self):
        def version(n, target):
            v = f"1.2.{n}"
            return {"tag_name": f"v{v}-preview", "name": f"AutoMsg {v}", "draft": False, "prerelease": True,
                    "assets": [{"name": f"AutoMsg-Lite-{v}-{name}", "size": 1, "state": "uploaded"}
                               for name in (target, "hot.json")]}
        rows = [version(1, "win-x64.zip")] + [version(n, "linux-arm64.tar.gz") for n in range(2, 5)]
        self.assertEqual(cleanup.release_plan(rows, "v1.2.4-preview"), (["v1.2.2-preview", "v1.2.3-preview"], ["v1.2.1-preview"]))
        rows[-1]["assets"].pop(1)
        self.assertFalse(cleanup.complete(rows[-1]))

    def test_retire_complete_legacy_only_after_linux_publication(self):
        def row(n, assets):
            return {"tag_name": f"v0.1.{n}", "name": "AutoMsg 0.1", "draft": False, "prerelease": False,
                    "assets": [{"name": f"AutoMsg-Lite-0.1.{n}-{a}", "size": 1, "state": "uploaded"} for a in assets]}
        old = row(1, ["mac-arm64.zip", "win-x64.zip", "hot.json"])
        new = row(2, ["linux-arm64.tar.gz", "hot.json"])
        self.assertEqual(cleanup.release_plan([old, new], "v0.1.2"), (["v0.1.1"], []))
        old["assets"].pop()
        self.assertEqual(cleanup.release_plan([old, new], "v0.1.2"), ([], ["v0.1.1"]))

    def test_complete_release_required(self):
        release = {"tag_name": "v1.2.3-preview", "name": "AutoMsg Lite 1.2.3",
                   "prerelease": True, "draft": False,
                   "assets": [{"name": "AutoMsg-Lite-1.2.3-" + name, "size": 1, "state": "uploaded"}
                              for name in ("linux-arm64.tar.gz", "hot.json")]}
        self.assertTrue(cleanup.owned(release))
        self.assertTrue(cleanup.complete(release))
        release["assets"].pop()
        self.assertFalse(cleanup.complete(release))

    def test_native_release_with_unified_brand_uses_asset_names(self):
        release = {"tag_name": "v1.2.3-preview", "name": "AutoMsg 1.2.3",
                   "prerelease": True, "draft": False,
                   "assets": [{"name": "AutoMsg-Lite-1.2.3-" + name, "size": 1, "state": "uploaded"}
                              for name in ("linux-arm64.tar.gz", "hot.json")]}
        self.assertTrue(cleanup.complete(release))
        self.assertEqual(cleanup.release_plan([release], release["tag_name"]), ([], []))
        release["assets"][1]["size"] = 0
        self.assertFalse(cleanup.complete(release))
        with self.assertRaises(RuntimeError):
            cleanup.release_plan([release], release["tag_name"])

    def test_incomplete_history_preserved_and_not_counted_as_fallback(self):
        def release(n, preview=False, valid=True):
            v = f"1.2.{n}"
            names = ["linux-arm64.tar.gz", "hot.json"]
            return {"tag_name": f"v{v}" + ("-preview" if preview else ""),
                    "name": f"AutoMsg Lite {v}", "prerelease": preview, "draft": False,
                    "assets": [{"name": f"AutoMsg-Lite-{v}-{name}", "size": 1, "state": "uploaded"}
                               for name in (names if valid else names[:1])]}
        rows = [release(n) for n in range(1, 9)] + [release(9, valid=False)]
        rows += [release(n, True) for n in range(1, 5)] + [release(5, True, False)]
        remove, incomplete = cleanup.release_plan(rows, "v1.2.8", "v1.2.8")
        self.assertEqual(set(remove), {f"v1.2.{n}" for n in range(1, 8)} |
                         {f"v1.2.{n}-preview" for n in range(1, 5)})
        self.assertEqual(set(incomplete), {"v1.2.9", "v1.2.5-preview"})
        self.assertNotIn("v1.2.9", remove)
        self.assertNotIn("v1.2.1", cleanup.release_plan(rows, "v1.2.8", "v1.2.1")[0])
        with self.assertRaises(RuntimeError):
            cleanup.release_plan(rows, "v1.2.9")

    def test_artifact_cleanup_only_completed_owned_old_builds(self):
        from datetime import datetime, timezone
        now = datetime(2026, 12, 13, 12, tzinfo=timezone.utc)
        a = {"id": 1, "name": "linux-lite-build", "expired": False,
             "created_at": "2026-12-11T00:00:00Z",
             "workflow_run": {"id": 2, "repository_id": 7, "head_repository_id": 7, "head_sha": "old"}}
        run = {"id": 2, "head_sha": "old", "repository": {"id": 7},
               "head_repository": {"id": 7}, "path": ".github/workflows/build.yml",
               "status": "completed", "conclusion": "success", "updated_at": "2026-12-11T01:00:00Z"}
        check = lambda artifact=a, job=run, protected=set(): cleanup.artifact_eligible(artifact, job, 7, protected, now)
        self.assertTrue(check())
        self.assertFalse(check(protected={"old"}))
        self.assertFalse(check(artifact={**a, "name": "unknown"}))
        self.assertFalse(check(artifact={**a, "workflow_run": {**a["workflow_run"], "head_repository_id": 8}}))
        self.assertFalse(check(job={**run, "status": "in_progress"}))
        self.assertFalse(check(job={**run, "path": ".github/workflows/other.yml"}))
        self.assertTrue(check(job={**run, "updated_at": "2026-12-13T01:00:00Z"}))
        self.assertFalse(check(job={**run, "updated_at": "2026-12-14T01:00:00Z"}))
        recent = {**run, "updated_at": "2026-12-12T01:00:00Z"}
        self.assertTrue(check(job=recent))
        self.assertTrue(check(job={**recent, "conclusion": "failure"}))
        self.assertTrue(check(job={**recent, "conclusion": "cancelled"}))
        self.assertFalse(check(job={**recent, "conclusion": "failure"}, protected={"old"}))
        self.assertTrue(check(job={**run, "conclusion": "failure"}))

if __name__ == "__main__":
    unittest.main()
