#!/usr/bin/env python3
"""Commits to a throwaway repository through the pre-commit hook in `.husky/pre-commit`.

The throwaway repository gets a copy of `.husky` and points `core.hooksPath` at `.husky/_`, as
husky does, so git reaches the hook through the same files as in a working tree of this
repository. Those run it as `sh -e <hook>`, so the hook has to be POSIX shell. The formatting
scripts the hook calls are replaced with stand-ins, so the test needs neither clang-format nor
the web dependencies.
"""

import os
import re
import shutil
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parents[3]
HUSKY_DIR = REPO_DIR / ".husky"
HOOK = HUSKY_DIR / "pre-commit"

FORMAT_SCRIPTS = [
    "scripts/git-hooks/clang-format-hooks/git-pre-commit-format",
    "scripts/git-hooks/prettier/write.sh",
]

# Joined here so that this file does not itself contain a phrase the hook refuses
CREDENTIAL_PHRASES = [" ".join(words) for words in [
    ("SECURITY", "KEY"),
    ("PRIVATE", "KEY"),
    ("BEGIN", "RSA"),
    ("BEGIN", "TRUSTED", "CERTIFICATE"),
    ("BEGIN", "CERTIFICATE"),
    ("BEGIN", "ENCRYPTED", "PRIVATE", "KEY"),
]]

STAND_IN = """#!/usr/bin/env sh
echo "$0" >> format-scripts-run
exit {exit_code}
"""


def write_executable(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(path.stat().st_mode | stat.S_IXUSR)


class PreCommitHookTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        home = Path(self.tmp.name) / "home"
        home.mkdir()
        self.repo = Path(self.tmp.name) / "repo"
        self.repo.mkdir()

        # HUSKY=0 in the caller's environment would switch the hook off
        self.env = {name: value for name, value in os.environ.items()
                    if not name.startswith("GIT_") and name != "HUSKY"}
        self.env.update({
            "HOME": str(home),
            "XDG_CONFIG_HOME": str(home / ".config"),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_NAME": "Test",
            "GIT_AUTHOR_EMAIL": "test@example.com",
            "GIT_COMMITTER_NAME": "Test",
            "GIT_COMMITTER_EMAIL": "test@example.com",
        })

        self.git("init", "--quiet")
        shutil.copytree(HUSKY_DIR, self.repo / ".husky")
        self.git("config", "core.hooksPath", ".husky/_")
        self.install_format_scripts()
        (self.repo / ".gitignore").write_text("format-scripts-run\n")
        self.git("add", ".")
        self.git("commit", "--quiet", "--no-verify", "-m", "Set up")

    def install_format_scripts(self, failing=None):
        for script in FORMAT_SCRIPTS:
            exit_code = 1 if script == failing else 0
            write_executable(self.repo / script, STAND_IN.format(exit_code=exit_code))

    def git(self, *args, check=True):
        result = subprocess.run(("git",) + args, cwd=self.repo, env=self.env,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if check and result.returncode != 0:
            self.fail("git {} failed:\n{}".format(" ".join(args), result.stdout))
        return result

    def commit_file(self, name, content):
        (self.repo / name).write_text(content)
        self.git("add", name)
        return self.git("commit", "--quiet", "-m", "Add " + name, check=False)

    def commit_count(self):
        return int(self.git("rev-list", "--count", "HEAD").stdout)

    def format_scripts_run(self):
        log = self.repo / "format-scripts-run"
        return log.read_text().split() if log.exists() else []

    def test_accepts_a_clean_file(self):
        result = self.commit_file("notes.txt", "Nothing secret here\n")

        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.commit_count(), 2)
        self.assertEqual(self.format_scripts_run(), FORMAT_SCRIPTS)

    def test_refuses_a_private_key(self):
        marker = "-----BEGIN OPENSSH {}-----".format(CREDENTIAL_PHRASES[1])

        result = self.commit_file("id_example", marker + "\nnot a key\n")

        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(CREDENTIAL_PHRASES[1], result.stdout)
        self.assertEqual(self.commit_count(), 1)

    def test_refuses_each_credential_phrase(self):
        for phrase in CREDENTIAL_PHRASES:
            with self.subTest(phrase=phrase):
                result = self.commit_file("credential.txt", "-----{}-----\n".format(phrase))

                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn("Aborting commit", result.stdout)
                self.assertEqual(self.commit_count(), 1)

    def test_commits_when_the_clang_format_script_fails(self):
        self.install_format_scripts(failing=FORMAT_SCRIPTS[0])

        result = self.commit_file("notes.txt", "Nothing secret here\n")

        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.commit_count(), 2)
        self.assertEqual(self.format_scripts_run(), FORMAT_SCRIPTS)

    def test_refuses_a_credential_when_the_clang_format_script_fails(self):
        self.install_format_scripts(failing=FORMAT_SCRIPTS[0])

        result = self.commit_file("credential.txt", "-----{}-----\n".format(CREDENTIAL_PHRASES[1]))

        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn("Aborting commit", result.stdout)
        self.assertEqual(self.commit_count(), 1)


class HookFileTest(unittest.TestCase):
    def test_hook_calls_the_format_scripts_in_the_repository(self):
        called = re.findall(r"^(scripts/\S+)", HOOK.read_text(), flags=re.MULTILINE)

        self.assertEqual(called, FORMAT_SCRIPTS)
        for script in called:
            with self.subTest(script=script):
                self.assertTrue(os.access(REPO_DIR / script, os.X_OK), script)


if __name__ == "__main__":
    unittest.main()
