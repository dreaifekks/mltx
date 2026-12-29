#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

python3 -c '
import hashlib
import os
import re
import subprocess
import sys

def run_git(*args):
    return subprocess.check_output(["git", *args])

findings = []

EMAIL_ALLOW_DOMAINS = {"example.com", "example.org", "example.net", "localhost", "users.noreply.github.com"}
HOME_ALLOW_USERS = {"example", "user", "dev", "runner", "alice", "bob", "you"}
TEAM_ID_ALLOW = {"YOURTEAMID", "TEAMID1234", "0000000000", "XXXXXXXXXX"}
TEAM_ID_SHA256 = "d315061911fff02bff34afc80e5f9161c9ac50de9cae5c07c399db777077bcb9"
SQ = chr(39)

TAILSCALE_IP_RE = re.compile(r"\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b")
TS_NET_RE = re.compile(r"\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net)\b", re.IGNORECASE)
EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b")
HOME_PATH_RE = re.compile(r"/(?:home|Users)/([A-Za-z0-9._-]+)(?:/|\b)")
PEM_RE = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")
TOKEN_RE = re.compile(r"\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,})\b")
TEAM_ID_ASSIGN_RE = re.compile(
    r"(?i)[\"`" + SQ + r"]?(?:APPLE_TEAM_ID|TEAM_ID|DEVELOPMENT_TEAM|SAFARI_DEVELOPMENT_TEAM|developmentTeam|team\s+id)[\"`" + SQ + r"]?\s*[:=]\s*[\"`" + SQ + r"]?([A-Z0-9]{10})\b"
)
CANDIDATE_TEAM_ID_RE = re.compile(r"\b[A-Z0-9]{10}\b")

def line_of(text, pos):
    return text.count("\n", 0, pos) + 1

def scan_text(label, text):
    for m in TAILSCALE_IP_RE.finditer(text):
        findings.append(f"{label}:{line_of(text, m.start())}: Tailscale CGNAT IP")
    for m in TS_NET_RE.finditer(text):
        host = m.group(1).lower()
        if host != "example.ts.net" and not host.endswith(".example.ts.net"):
            findings.append(f"{label}:{line_of(text, m.start())}: Tailscale hostname")
    for m in EMAIL_RE.finditer(text):
        domain = m.group(1).lower()
        if domain not in EMAIL_ALLOW_DOMAINS and not domain.endswith(".users.noreply.github.com"):
            findings.append(f"{label}:{line_of(text, m.start())}: personal email")
    for m in HOME_PATH_RE.finditer(text):
        if m.group(1) not in HOME_ALLOW_USERS:
            findings.append(f"{label}:{line_of(text, m.start())}: personal home path")
    for m in PEM_RE.finditer(text):
        findings.append(f"{label}:{line_of(text, m.start())}: PEM private key header")
    for m in TOKEN_RE.finditer(text):
        findings.append(f"{label}:{line_of(text, m.start())}: potential API token")
    for m in TEAM_ID_ASSIGN_RE.finditer(text):
        val = m.group(1)
        if val not in TEAM_ID_ALLOW:
            findings.append(f"{label}:{line_of(text, m.start())}: concrete Apple Team ID assignment")
    for m in CANDIDATE_TEAM_ID_RE.finditer(text):
        tok = m.group(0)
        if hashlib.sha256(tok.encode("ascii")).hexdigest() == TEAM_ID_SHA256:
            findings.append(f"{label}:{line_of(text, m.start())}: Apple Team ID matched SHA-256 fingerprint")

def scan_blob(label, raw):
    if b"\x00" in raw:
        return
    scan_text(label, raw.decode("utf-8", errors="ignore"))

index_entries = run_git("ls-files", "--stage", "-z").decode("utf-8", errors="ignore").split("\x00")
seen_paths = set()
for entry in index_entries:
    if not entry:
        continue
    meta, rel = entry.split("\t", 1)
    _, sha, _ = meta.split()
    seen_paths.add(rel)
    scan_blob(f"index:{rel}", run_git("cat-file", "blob", sha))

modified = run_git("diff", "--name-only", "-z").decode("utf-8", errors="ignore").split("\x00")
for rel in modified:
    if rel and os.path.isfile(rel):
        with open(rel, "rb") as f:
            scan_blob(f"worktree:{rel}", f.read())

others = run_git("ls-files", "-z", "--others", "--exclude-standard").decode("utf-8", errors="ignore").split("\x00")
for rel in others:
    if rel and os.path.isfile(rel):
        with open(rel, "rb") as f:
            scan_blob(f"untracked:{rel}", f.read())

if findings:
    for item in findings:
        print(f"FAIL privacy: {item}", file=sys.stderr)
    sys.exit(1)
print(f"check-privacy: ok ({len(seen_paths)} indexed files)")
'
