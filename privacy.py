"""Offline checks on staged content and all reachable Git history. Never echo matches."""
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", "--no-replace-objects", *args])


def risks(text):
    rules = {
        "credential": r"(?i)(?:csdk_|github_pat_|gh[pousr]_|sk-|ngrok_|AKIA|ASIA)[A-Za-z0-9_-]{15,}|-----BEGIN [A-Z ]*PRIVATE[ ]KEY-----",
        "literal secret": r"""(?i)(?:api[_-]?key|passw(?:or)?d|token|secret|authorization|authtoken)["']?\s*[:=]\s*["']?[a-z0-9_.+/=-]{8,}|bearer\s+[a-z0-9_.-]{10,}""",
        "private path": r"(?i)/(?:Users|home|workspace/scratch)/[^/\s]+/|[A-Z]:\\Users\\",
        "URL credentials": r"https?://[^\s/]+:[^\s/]+@|[?&](?:sig|X-Amz-Signature|access_token)=",
        "email": r"(?i)[\w.+-]+@[\w.-]+\.[a-z]{2,}",
        "private worker label": r"(?i)\broyale-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-(?:S\d{2}|[A-D])\b",
    }
    text = text.replace("codex@openai.com", "")
    text = re.sub(r"[\w.+-]+@users\.noreply\.github\.com\b", "", text)
    return [name for name, pattern in rules.items() if re.search(pattern, text)]


def commit_text(text):
    # GitHub creates a temporary merge commit for pull request checks.
    headers, separator, message = text.partition("\n\n")
    headers = re.sub(r"(?m)^((?:author|committer) [^\n<>]+ )<noreply@github\.com>(?= [0-9]+ [+-][0-9]{4}$)",
                     r"\1<github-service>", headers)
    return headers + separator + message


def main():
    if "--test" in sys.argv:
        for fake in ["csdk_" + "x"*24, "ghp_" + "x"*25, "a@"+"b.example", "token="+"x"*18, "/"+"home/person/file"]:
            assert risks(fake)
        assert not risks("process.env.COMPUTE_API_KEY")
        service = "noreply@" + "github.com"
        header = f"committer GitHub <{service}> 123 +0000"
        assert not risks(commit_text(header))
        assert risks(commit_text(header + "\n\n" + service))
        assert risks(commit_text(header.replace("noreply", "person")))
        return
    found = set()
    seen = set()

    def check(oid, text):
        for reason in risks(text):
            found.add((oid[:10], reason))

    def blobs(rows):
        for row in rows.split(b"\0"):
            if not row:
                continue
            meta, path = row.split(b"\t", 1)
            oid = meta.split()[-2 if meta.endswith(b" 0") else -1].decode()
            path = path.decode(errors="replace")
            check(oid, path)
            parts = PurePosixPath(path.lower()).parts
            name = parts[-1]
            if (set(parts) & {"runs", "snapshots", "secrets", "replays", "private.json", ".npmrc", ".netrc",
                             ".compute", ".ngrok", "ngrok.yml", "ngrok.yaml"}
                    or name.startswith((".env", "private.json", "fleet.json", "id_rsa", "id_ed25519"))
                    or (name.startswith(("credentials", "secrets")) and name.endswith(".json"))
                    or name.endswith((".key", ".pem", ".har", ".p12", ".pfx", ".log", ".sqlite", ".db", ".bundle"))):
                found.add((oid[:10], "sensitive filename"))
            if oid in seen:
                continue
            seen.add(oid)
            data = git("cat-file", "blob", oid)
            if b"\0" in data:
                found.add((oid[:10], "binary needs manual review"))
            else:
                check(oid, data.decode(errors="replace"))

    args = sys.argv[1:]
    roots = []
    if args == ["--staged"]:
        for identity in ("GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"):
            check(identity, git("var", identity).decode(errors="replace"))
    elif args[:1] == ["--message"]:
        check("message", Path(args[1]).read_text(errors="replace"))
    elif args == ["--push"]:
        if git("rev-parse", "--is-shallow-repository").strip() == b"true":
            sys.exit("Full history required for outgoing privacy checks.")
        # Read the actual proposed objects, including detached commits and tags.
        for line in sys.stdin.buffer:
            _, raw, destination, _ = line.split()
            if not raw.strip(b"0"):
                continue
            if not re.fullmatch(rb"[0-9a-f]{40,64}", raw):
                sys.exit("Invalid object ID")
            oid = raw.decode()
            check(oid, destination.decode(errors="replace"))
            while git("cat-file", "-t", oid).strip() == b"tag":
                tag = git("cat-file", "tag", oid).decode(errors="replace")
                check(oid, tag)
                oid = tag.splitlines()[0].split()[1]
            if git("cat-file", "-t", oid).strip() != b"commit":
                sys.exit("Cannot scan a non-commit push")
            roots.append(oid)
    elif not args:
        roots = ["--all", "HEAD"]
    else:
        sys.exit("Unknown privacy check")
    commits = git("rev-list", *roots).decode().splitlines() if roots else []
    for oid in commits:
        check(oid, commit_text(git("cat-file","commit",oid).decode(errors="replace")))
        blobs(git("ls-tree","-rz",oid))
    if not args or args == ["--staged"]:
        blobs(git("ls-files","--stage","-z"))
    print(len(commits), "commits,", len(seen), "unique file versions,", len(found), "flags")
    for oid, reason in sorted(found):
        print(oid, reason)
    sys.exit(bool(found))


if __name__ == "__main__":
    main()
