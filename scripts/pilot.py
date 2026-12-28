"""Launch a bounded pilot from an interactive, trusted checkout."""
import argparse
import getpass
import os
from pathlib import Path
import shutil
import subprocess
import sys
import warnings

ROOT = Path(__file__).resolve().parents[1]


def keychain_value(name):
    if sys.platform != "darwin":
        sys.exit("--keychain requires macOS.")
    service = "sandbox-royale-compute" if name == "COMPUTE_API_KEY" else "sandbox-royale-openai"
    try:
        result = subprocess.run(
            ["/usr/bin/security", "find-generic-password", "-a", "sandbox-royale",
             "-s", service, "-w", str(Path.home() / "Library/Keychains/login.keychain-db")],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env={"PATH": "/usr/bin:/bin"}, check=True, timeout=60,
        )
        return result.stdout.decode("ascii").rstrip("\r\n")
    except (OSError, subprocess.SubprocessError, UnicodeError):
        sys.exit(f"Cannot read {service} from Keychain. Check the item and access permission.")


def credential(name, keychain):
    value = keychain_value(name) if keychain else os.environ.get(name)
    if not keychain and not value:
        if not sys.stdin.isatty():
            sys.exit(f"Missing {name}. Use a secret manager or interactive terminal.")
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            value = getpass.getpass(f"{name} (hidden): ")
    if not value or any(ch.isspace() for ch in value):
        sys.exit(f"Invalid {name}")
    return value


def keychain_node():
    # Ignore relative PATH entries and reject binaries inside the checkout.
    paths = [p for p in os.get_exec_path() if os.path.isabs(p)]
    binary = shutil.which("node", path=os.pathsep.join(paths)) if paths else None
    if binary:
        node = Path(binary).resolve()
        if ROOT not in node.parents and ROOT not in Path(binary).parents:
            return str(node)
    sys.exit("Select a trusted Node installation outside the checkout.")


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("stage", choices=["auth", "plan", "trusted", "isolation", "hybrid"])
    parser.add_argument("--count", choices=["4", "8", "16"], default="4",
                        help="Default 4. With 16, allow $2.00 compute and $1.20 for hybrid model calls.")
    parser.add_argument("--keychain", action="store_true",
                        help="Read required keys exclusively from macOS Keychain.")
    parser.add_argument("--approve-cost", action="store_true")
    parser.add_argument("--accept-local-cap", action="store_true",
                        help="Check managed rates locally. Creation can incur charges before validation.")
    parser.add_argument("--supply-bwrap", action="store_true",
                        help="Supply a verified Debian amd64 Bubblewrap package to restricted workers.")
    args = parser.parse_args()
    if args.stage == "isolation" and args.count != "4":
        parser.error("isolation requires --count 4")
    if args.supply_bwrap and args.stage not in ("isolation", "hybrid"):
        parser.error("--supply-bwrap requires isolation or hybrid")
    if args.stage == "auth" and (args.approve_cost or args.accept_local_cap):
        parser.error("auth does not accept compute flags")
    if args.stage not in ("auth", "plan") and not args.approve_cost:
        parser.error("paid stage requires --approve-cost")

    # No inherited platform overrides, Node preload scripts or unrelated keys.
    node = keychain_node() if args.keychain else "node"
    env = {"PATH": os.environ["PATH"]}
    if args.stage == "auth":
        env["OPENAI_API_KEY"] = credential("OPENAI_API_KEY", args.keychain)
        os.chdir(ROOT)
        return os.execvpe(node, [node, "cloud/auth.mjs"], env)
    env["COMPUTE_API_KEY"] = credential("COMPUTE_API_KEY", args.keychain)
    mode = "plan" if args.stage == "plan" else "run"
    command = [node, "cloud/cli.mjs", mode, "--pilot", "--count", args.count, "--hourly-cap", "0.5", "--seed", "317"]
    if args.stage == "plan":
        command.append("--hybrid")
    if args.stage == "isolation":
        command.append("--isolation-only")
    if args.stage == "hybrid":
        env["OPENAI_API_KEY"] = credential("OPENAI_API_KEY", args.keychain)
        command.extend(["--hybrid", "--approve-model"])
    if args.supply_bwrap:
        command.append("--supply-bwrap")
    if args.accept_local_cap:
        command.append("--accept-local-cap")
    if args.approve_cost:
        command.append("--approve-compute")
    # Let Node own termination signals through the end of sandbox cleanup.
    os.chdir(ROOT)
    os.execvpe(command[0], command, env)


if __name__ == "__main__":
    sys.exit(main())
