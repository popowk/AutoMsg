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

    def test_complete_release_required(self):
        release = {"tag_name": "v1.2.3-preview", "name": "AutoMsg Lite 1.2.3",
                   "prerelease": True, "draft": False,
                   "assets": [{"name": "AutoMsg-Lite-1.2.3-" + name, "size": 1, "state": "uploaded"}
                              for name in ("mac-arm64.zip", "win-x64.zip", "hot.json")]}
        self.assertTrue(cleanup.owned(release))
        self.assertTrue(cleanup.complete(release))
        release["assets"].pop()
        self.assertFalse(cleanup.complete(release))

if __name__ == "__main__":
    unittest.main()
