#!/usr/bin/env python3
"""Select the push/PR commit range without interpolating event data in a shell."""
import os
import re
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]
head = os.environ["HEAD_SHA"]
base = os.environ.get("BASE_SHA", "")
for value in (head, base):
    if value and not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", value):
        raise SystemExit("Invalid commit identifier")
revision_range = head
if base and not re.fullmatch("0+", base):
    exists = subprocess.run(["git", "cat-file", "-e", base], cwd=root, capture_output=True)
    if exists.returncode:
        raise SystemExit("Base commit unavailable; cannot verify the complete push")
    revision_range = base + ".." + head
subprocess.run(["python3", str(root / "scripts/check-secrets.py"), "--range", revision_range], cwd=root, check=True)
