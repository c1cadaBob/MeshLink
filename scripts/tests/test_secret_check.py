"""Behavior checks using synthetic credentials in disposable Git repositories."""
import base64
import contextlib
import importlib.util
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("secret_check", SOURCE / "scripts/check-secrets.py")
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class SecretCheckTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="meshlink-audit-test-")
        self.root = Path(self.temp.name)
        self.previous = audit.ROOT
        audit.ROOT = self.root
        self.addCleanup(setattr, audit, "ROOT", self.previous)
        self.addCleanup(self.temp.cleanup)
        self.git("init", "-q")
        self.git("config", "user.name", "Security test")
        self.git("config", "user.email", "test@example.invalid")
        shutil.copyfile(SOURCE / ".gitleaks.toml", self.root / ".gitleaks.toml")
        self.binary = audit.scanner_binary()

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, capture_output=True, check=True).stdout.decode().strip()

    def stage(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        self.git("add", "--", name)

    @staticmethod
    def credential():
        return "Private" + "Key = " + base64.b64encode(os.urandom(32)).decode() + "\n"

    def test_rejects_sensitive_paths_even_when_forced(self):
        for name in [".env.dev", "nested/.env.local", "artifacts/screenshot.png", "backup.db",
                     "server.key", "client.ovpn", "wg0.conf", "playwright/.auth/state.json"]:
            with self.subTest(name=name):
                self.assertTrue(audit.prohibited_path(name))
        for name in [".env.production.example", ".env.sample", "services/dao/secret_test.go",
                     "www/src/components/secret-input.tsx", "services/geoip/geoip-country.mmdb.gz"]:
            with self.subTest(name=name):
                self.assertFalse(audit.prohibited_path(name))
        self.stage(".env.dev", "harmless placeholder\n")
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(audit.AuditError):
            audit.scan(self.binary)

    def test_scans_index_even_if_worktree_was_cleaned(self):
        sensitive = self.credential()
        self.stage("client.txt", sensitive)
        (self.root / "client.txt").write_text("safe current worktree\n")
        output = io.StringIO()
        with contextlib.redirect_stdout(output), self.assertRaises(audit.AuditError):
            audit.scan(self.binary)
        self.assertNotIn(sensitive.split(" = ")[1].strip(), output.getvalue())
        self.assertIn("meshlink-wireguard-private-key", output.getvalue())

    def test_unstaged_changes_do_not_replace_safe_index(self):
        self.stage("client.txt", "safe staged content\n")
        (self.root / "client.txt").write_text(self.credential())
        with contextlib.redirect_stdout(io.StringIO()):
            audit.scan(self.binary)

    def test_templates_are_allowed(self):
        self.stage(".env.production.example", "APP_GLOBAL_SECRET=replace-with-a-random-secret\n")
        with contextlib.redirect_stdout(io.StringIO()):
            audit.scan(self.binary)

    def test_global_secret_literal_is_rejected(self):
        value = os.urandom(24).hex()
        self.stage("config.txt", "APP_GLOBAL_SECRET=" + value + "\n")
        output = io.StringIO()
        with contextlib.redirect_stdout(output), self.assertRaises(audit.AuditError):
            audit.scan(self.binary)
        self.assertNotIn(value, output.getvalue())

    def test_default_provider_rules_still_apply(self):
        value = "gh" + "p_" + os.urandom(24).hex()[:36]
        self.stage("client.txt", "access_token = \"" + value + "\"\n")
        output = io.StringIO()
        with contextlib.redirect_stdout(output), self.assertRaises(audit.AuditError):
            audit.scan(self.binary)
        self.assertNotIn(value, output.getvalue())

    def test_test_fixture_exemption_does_not_apply_elsewhere(self):
        self.stage("config.txt", "APP_GLOBAL_SECRET=" + "public-ingress-test" + "\n")
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(audit.AuditError):
            audit.scan(self.binary)

    def test_secret_deleted_later_still_blocks_outgoing_history(self):
        self.stage("client.txt", self.credential())
        self.git("commit", "-qm", "synthetic credential fixture")
        first = self.git("rev-parse", "HEAD")
        self.stage("client.txt", "removed\n")
        self.git("commit", "-qm", "remove fixture")
        second = self.git("rev-parse", "HEAD")
        remote_zero = "0" * len(first)
        incoming = io.StringIO("refs/heads/main %s refs/heads/main %s\n" % (second, remote_zero))
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            old_stdin = audit.sys.stdin
            try:
                audit.sys.stdin = incoming
                commits = audit.commits_to_push()
            finally:
                audit.sys.stdin = old_stdin
            self.assertIn(first, commits)
            with self.assertRaises(audit.AuditError):
                audit.scan(self.binary, revision=first)
            audit.scan(self.binary, revision=second)

    def test_symlink_is_not_followed(self):
        (self.root / "outside.txt").write_text(self.credential())
        (self.root / "link.txt").symlink_to(self.root / "outside.txt")
        self.git("add", "link.txt")
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(audit.AuditError):
            audit.scan(self.binary)

    def test_missing_scanner_blocks(self):
        old = os.environ.get("GITLEAKS_BIN")
        try:
            os.environ["GITLEAKS_BIN"] = str(self.root / "missing-scanner")
            with self.assertRaises(OSError):
                audit.scanner_binary()
        finally:
            if old is None:
                os.environ.pop("GITLEAKS_BIN", None)
            else:
                os.environ["GITLEAKS_BIN"] = old


if __name__ == "__main__":
    unittest.main()
