#!/usr/bin/env python3
"""Scan real Git blobs without displaying secret values or executing files."""
import argparse
import fnmatch
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "8.30.1"


class AuditError(Exception):
    pass


def git(*args, check=True):
    result = subprocess.run(["git", *args], cwd=ROOT, capture_output=True)
    if check and result.returncode:
        raise AuditError("Git operation failed: " + args[0])
    return result


def prohibited_path(name):
    path = PurePosixPath(name)
    parts = [p.lower() for p in path.parts]
    base = path.name.lower()
    if path.is_absolute() or ".." in path.parts:
        return True
    if any(p in {"artifacts", "backups", "node_modules", ".git", ".ssh", ".aws", ".gnupg",
                 "secrets", ".credentials", ".auth", "test-results", "playwright-report"} for p in parts):
        return True
    if base == ".env" or base.startswith(".env."):
        return not base.endswith((".example", ".sample"))
    if base in {".envrc", "credentials.json", "admin-credentials.json", "id_rsa", "id_ed25519",
                "id_ecdsa", "id_dsa", ".npmrc", ".pypirc", ".netrc", "storage-state.json", "storagestate.json"}:
        return True
    patterns = ("*.db", "*.db-*", "*.sqlite", "*.sqlite-*", "*.sqlite3", "*.sqlite3-*", "*.sql",
                "*.dump", "*.bak", "*.backup", "*.tar", "*.tar.gz", "*.tgz", "*.zip", "*.sql.gz",
                "*.key", "*.pem", "*.p12", "*.pfx", "*.keystore", "*.ovpn", "wg[0-9]*.conf",
                "wg-client*.conf", "service-account*.json", "storage-state*.json", "storagestate*.json")
    return any(fnmatch.fnmatchcase(base, pattern) for pattern in patterns)


def entries_for(revision=None):
    if revision:
        raw = git("ls-tree", "-r", "-z", revision).stdout
        return [(mode.decode(), oid.decode(), os.fsdecode(name))
                for entry in raw.split(b"\0") if entry
                for metadata, name in [entry.split(b"\t", 1)]
                for mode, kind, oid in [metadata.split(b" ")]]
    raw = git("ls-files", "--stage", "-z").stdout
    entries = []
    for entry in raw.split(b"\0"):
        if not entry:
            continue
        metadata, name = entry.split(b"\t", 1)
        mode, oid, stage = metadata.split(b" ")
        if stage != b"0":
            raise AuditError("Resolve Git conflicts before scanning.")
        entries.append((mode.decode(), oid.decode(), os.fsdecode(name)))
    return entries


def write_blobs(entries, destination):
    violations = []
    for mode, oid, name in entries:
        if prohibited_path(name):
            violations.append((name, "sensitive/generated file path"))
        if mode not in {"100644", "100755"}:
            violations.append((name, "symlinks/submodules require explicit source review"))
    if violations:
        for name, rule in violations:
            print(json.dumps({"file": name, "rule": rule}, ensure_ascii=True))
        raise AuditError("Prohibited files found; unstage them and update local ignore rules.")
    with subprocess.Popen(["git", "cat-file", "--batch"], cwd=ROOT, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        try:
            for mode, oid, name in entries:
                proc.stdin.write((oid + "\n").encode()); proc.stdin.flush()
                header = proc.stdout.readline().split()
                if len(header) != 3 or header[1] != b"blob":
                    raise AuditError("Cannot read a Git blob.")
                size = int(header[2])
                target = destination / name
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("wb") as stream:
                    remaining = size
                    while remaining:
                        chunk = proc.stdout.read(min(remaining, 1024 * 1024))
                        if not chunk:
                            raise AuditError("Truncated Git blob.")
                        stream.write(chunk); remaining -= len(chunk)
                if proc.stdout.read(1) != b"\n":
                    raise AuditError("Invalid Git blob boundary.")
        finally:
            proc.stdin.close()
            proc.wait()


def write_worktree(destination):
    names = set(git("ls-files", "-z").stdout.split(b"\0"))
    names.update(git("ls-files", "--others", "--exclude-standard", "-z").stdout.split(b"\0"))
    count = 0
    for encoded in sorted(names):
        if not encoded:
            continue
        name = os.fsdecode(encoded)
        src = ROOT / name
        if src.is_symlink() or prohibited_path(name):
            print(json.dumps({"file": name, "rule": "sensitive path or symlink"}))
            raise AuditError("Prohibited worktree file found.")
        if src.is_file():
            dst = destination / name; dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst); count += 1
    return count


def scanner_binary():
    binary = os.environ.get("GITLEAKS_BIN") or shutil.which("gitleaks")
    if not binary:
        raise AuditError("Gitleaks 8.30.1 is required; install it as described in SECURITY.md.")
    result = subprocess.run([binary, "version"], capture_output=True, text=True)
    if result.returncode or result.stdout.strip().removeprefix("v") != VERSION:
        raise AuditError("Gitleaks version must be 8.30.1; see SECURITY.md.")
    return binary


def scan(binary, revision=None, worktree=False):
    with tempfile.TemporaryDirectory(prefix="meshlink-secret-check-") as temp:
        base = Path(temp); snapshot = base / "files"; snapshot.mkdir()
        if worktree:
            count = write_worktree(snapshot)
        else:
            entries = entries_for(revision); write_blobs(entries, snapshot); count = len(entries)
        report = base / "report.json"
        result = subprocess.run([binary, "dir", str(snapshot), "--config", str(ROOT / ".gitleaks.toml"),
                                 "--redact=100", "--ignore-gitleaks-allow", "--no-banner", "--max-archive-depth=2",
                                 "--max-decode-depth=2", "--report-format=json", "--report-path", str(report)],
                                capture_output=True)
        findings = json.loads(report.read_text()) if report.exists() else []
        for finding in findings:
            name = finding.get("File", "")
            try:
                name = str(Path(name).relative_to(snapshot))
            except ValueError:
                pass
            print(json.dumps({"file": name, "line": finding.get("StartLine"), "rule": finding.get("RuleID")}, ensure_ascii=True))
        if result.returncode or findings:
            raise AuditError("Secret scan failed (exit %s, %s findings); values are redacted." % (result.returncode, len(findings)))
        print("Secret check passed: %s, %s files." % (revision[:12] if revision else ("worktree" if worktree else "index"), count))


def commits_to_push():
    commits = []
    for line in sys.stdin:
        fields = line.split()
        if len(fields) != 4:
            raise AuditError("Invalid pre-push input.")
        local_ref, local, remote_ref, remote = fields
        if re.fullmatch("0+", local):
            continue
        if not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", local):
            raise AuditError("Invalid commit identifier.")
        args = ["rev-list", "--reverse", local]
        if not re.fullmatch("0+", remote) and git("cat-file", "-e", remote, check=False).returncode == 0:
            args.append("^" + remote)
        else:
            args.extend(["--not", "--remotes"])
        commits.extend(git(*args).stdout.decode().splitlines())
    return list(dict.fromkeys(commits))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--staged", action="store_true")
    mode.add_argument("--worktree", action="store_true")
    mode.add_argument("--push", action="store_true")
    mode.add_argument("--range", dest="commit_range")
    args = parser.parse_args()
    binary = scanner_binary()
    if args.push or args.commit_range:
        commits = commits_to_push() if args.push else git("rev-list", "--reverse", args.commit_range).stdout.decode().splitlines()
        for commit in commits:
            scan(binary, revision=commit)
        print("Checked %s outgoing commits." % len(commits))
    else:
        scan(binary, worktree=args.worktree)


if __name__ == "__main__":
    try:
        main()
    except (AuditError, OSError, ValueError, subprocess.SubprocessError) as error:
        print("Secret check blocked: " + str(error), file=sys.stderr)
        sys.exit(1)
