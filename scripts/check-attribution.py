#!/usr/bin/env python3
"""Verify Git commit authors, committers, and Co-authored-by trailers are free of AI attribution."""
import os
import re
import subprocess
import sys

BLOCKED_RE = re.compile(
    r"\b(?:claude|codex|gemini|antigravity|(?:github\s+)?copilot)(?:\[bot\])?(?:\b|$)",
    re.IGNORECASE,
)
SEP = "\x1f"
REC = "\x1e"

def check(base="origin/master", tip="HEAD"):
    rng = tip if not base else f"{base}..{tip}"
    fmt = f"%H{SEP}%an{SEP}%cn{SEP}%(trailers:key=Co-authored-by,valueonly,unfold){REC}"
    out = subprocess.check_output(
        ["git", "log", f"--format={fmt}", "--end-of-options", rng, "--"],
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    bad = []
    count = 0
    for record in out.split(REC):
        record = record.strip("\r\n")
        if not record:
            continue
        count += 1
        sha, author, committer, trailers = record.split(SEP, 3)
        for field, val in (("author", author), ("committer", committer), ("Co-authored-by", trailers)):
            if val and BLOCKED_RE.search(val):
                bad.append(f"{sha[:12]}: blocked {field} attribution: {val.strip()}")
    if bad:
        for line in bad:
            print(f"FAIL attribution: {line}", file=sys.stderr)
        return 1
    print(f"check-attribution: ok ({count} commit(s) in {rng})")
    return 0

if __name__ == "__main__":
    base = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("BASE", "origin/master")
    tip = sys.argv[2] if len(sys.argv) > 2 else os.environ.get("TIP", "HEAD")
    sys.exit(check(base=base, tip=tip))
