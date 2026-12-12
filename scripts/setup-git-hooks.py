#!/usr/bin/env python3
"""Enable the versioned hooks in this repository only."""
from pathlib import Path
import subprocess


def main():
    root = Path(__file__).resolve().parents[1]
    subprocess.run(["git", "rev-parse", "--git-dir"], cwd=root, check=True, stdout=subprocess.DEVNULL)
    for name in ("pre-commit", "pre-push"):
        hook = root / ".githooks" / name
        hook.chmod(hook.stat().st_mode | 0o111)
    subprocess.run(["git", "config", "--local", "core.hooksPath", ".githooks"], cwd=root, check=True)
    print("Installed local pre-commit and pre-push checks. See SECURITY.md for Gitleaks setup.")


if __name__ == "__main__":
    main()
