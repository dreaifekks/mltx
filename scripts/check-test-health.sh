#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

python3 -c '
import os
import re
import subprocess
import sys
from pathlib import Path

LEGACY_PROD_FILE_CEILINGS = {}
LEGACY_TEST_FILE_CEILINGS = {}
PROD_MAX_LOC = 1200
TEST_MAX_LOC = 1500
MAX_E2E_JS_READFILESYNC = 0
MAX_E2E_WAIT_FOR_TIMEOUT = 2
FRAGMENT_TEST_RE = re.compile(
    r"(?:^|[-_./])(?:(?:round|stage|phase)(?:\d+\b|[-_.][a-z0-9]+)|review[-_.]?regressions?\b)",
    re.IGNORECASE,
)
SQ = chr(39)

errors = []

def strip_js_comments(src):
    out = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if c in (SQ, "\"", "`"):
            quote = c
            out.append(c)
            i += 1
            while i < n:
                ch = src[i]
                out.append(ch)
                if ch == "\\":
                    i += 1
                    if i < n:
                        out.append(src[i])
                elif ch == quote:
                    i += 1
                    break
                i += 1
        elif c == "/" and nxt == "/":
            i += 2
            while i < n and src[i] != "\n":
                i += 1
        elif c == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (src[i] == "*" and src[i + 1] == "/"):
                if src[i] == "\n":
                    out.append("\n")
                i += 1
            i += 2
        else:
            out.append(c)
            i += 1
    return "".join(out)

def extract_first_call_arg(code, open_paren_idx):
    depth = 1
    i = open_paren_idx + 1
    n = len(code)
    start = i
    while i < n and depth > 0:
        c = code[i]
        if c in (SQ, "\"", "`"):
            quote = c
            i += 1
            while i < n:
                ch = code[i]
                if ch == "\\":
                    i += 2
                    continue
                if ch == quote:
                    break
                i += 1
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return code[start:i]
        elif c == "," and depth == 1:
            return code[start:i]
        i += 1
    return code[start:n]

if not Path("PRIVACY.md").is_file():
    errors.append("PRIVACY.md must exist at repository root")
for req in ("FOCUS.md", "AGENTS.md", "test/AGENTS.md", "docs/README.md"):
    if not Path(req).is_file():
        errors.append(f"required steering doc missing: {req}")

claude_path = Path("CLAUDE.md")
if not claude_path.exists() and not claude_path.is_symlink():
    errors.append("CLAUDE.md missing (must symlink or match AGENTS.md)")
elif claude_path.is_symlink():
    if os.readlink(claude_path) != "AGENTS.md":
        errors.append(f"CLAUDE.md symlink target must be AGENTS.md (got {os.readlink(claude_path)})")
elif Path("AGENTS.md").is_file() and claude_path.read_text("utf-8") != Path("AGENTS.md").read_text("utf-8"):
    errors.append("CLAUDE.md must be a symlink to or identical copy of AGENTS.md")

raw_files = subprocess.check_output(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"])
files = sorted({f for f in raw_files.decode("utf-8", errors="ignore").split("\x00") if f and os.path.isfile(f)})

e2e_js_reads = []
wait_timeout_hits = []
const_re = re.compile(
    r"(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*?[" + SQ + r"\"`]([^" + SQ + r"\"`]+\.(?:js|mjs|cjs))[" + SQ + r"\"`]"
)

for rel in files:
    is_test = rel.startswith("test/")
    if is_test and FRAGMENT_TEST_RE.search(rel):
        errors.append(f"fragment test filename disallowed: {rel}")

    if rel.endswith((".js", ".mjs", ".cjs", ".css")):
        with open(rel, "r", encoding="utf-8", errors="ignore") as f:
            src = f.read()
        loc = src.count("\n") + (1 if src and not src.endswith("\n") else 0)
        if is_test:
            ceiling = LEGACY_TEST_FILE_CEILINGS.get(rel, TEST_MAX_LOC)
            if loc > ceiling:
                errors.append(f"test file exceeds {ceiling} LOC: {rel} ({loc})")
        else:
            ceiling = LEGACY_PROD_FILE_CEILINGS.get(rel, PROD_MAX_LOC)
            if loc > ceiling:
                errors.append(f"prod/script file exceeds {ceiling} LOC: {rel} ({loc})")

    if rel.startswith("test/") and (rel.endswith("-e2e.mjs") or re.search(r"\.(?:test|spec)\.[cm]?js$", rel)):
        src = Path(rel).read_text("utf-8", errors="ignore")
        code = strip_js_comments(src)
        for m in re.finditer(r"waitForTimeout\s*\(", code):
            line = code.count("\n", 0, m.start()) + 1
            wait_timeout_hits.append(f"{rel}:{line}")

        const_map = {m.group(1): m.group(2) for m in const_re.finditer(code)}
        for m in re.finditer(r"\breadFileSync\s*\(", code):
            arg = extract_first_call_arg(code, m.end() - 1)
            line = code.count("\n", 0, m.start()) + 1
            if re.search(r"\.(?:js|mjs|cjs)\b", arg):
                e2e_js_reads.append(f"{rel}:{line}")
            else:
                for ident, target in const_map.items():
                    if re.search(rf"\b{re.escape(ident)}\b", arg):
                        e2e_js_reads.append(f"{rel}:{line} ({ident} -> {target})")
                        break

if len(e2e_js_reads) > MAX_E2E_JS_READFILESYNC:
    errors.append(
        f"E2E .js/.mjs/.cjs readFileSync count {len(e2e_js_reads)} exceeds {MAX_E2E_JS_READFILESYNC}: " + ", ".join(e2e_js_reads)
    )
if len(wait_timeout_hits) > MAX_E2E_WAIT_FOR_TIMEOUT:
    errors.append(
        f"E2E waitForTimeout count {len(wait_timeout_hits)} exceeds {MAX_E2E_WAIT_FOR_TIMEOUT}: " + ", ".join(wait_timeout_hits)
    )

if errors:
    for err in errors:
        print(f"FAIL test-health: {err}", file=sys.stderr)
    sys.exit(1)

print(
    f"check-test-health: ok ({len(files)} files, "
    f"js_readFileSync={len(e2e_js_reads)}/{MAX_E2E_JS_READFILESYNC}, "
    f"waitForTimeout={len(wait_timeout_hits)}/{MAX_E2E_WAIT_FOR_TIMEOUT})"
)
'
