"""Launch one four- or eight-worker experiment from an interactive, trusted checkout."""
import argparse
import getpass
import os
from pathlib import Path
import sys
import warnings

ROOT = Path(__file__).resolve().parents[1]


def credential(name):
    value = os.environ.get(name)
    if not value:
        if not sys.stdin.isatty():
            sys.exit(f"Missing {name}. Use a secret manager or interactive terminal.")
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            value = getpass.getpass(f"{name} (hidden): ")
    if not value or any(ch.isspace() for ch in value):
        sys.exit(f"Invalid {name}")
    return value


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("stage", choices=["plan", "trusted", "isolation", "hybrid"])
    parser.add_argument("--count", choices=["4", "8"], default="4",
                        help="Default 4. With 8, allow $1.00 compute and $0.60 for hybrid model calls.")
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
    if args.stage != "plan" and not args.approve_cost:
        parser.error("paid stage requires --approve-cost")

    # No inherited platform overrides, Node preload scripts or unrelated keys.
    env = {"PATH": os.environ["PATH"]}
    env["COMPUTE_API_KEY"] = credential("COMPUTE_API_KEY")
    mode = "plan" if args.stage == "plan" else "run"
    command = ["node", "cloud/cli.mjs", mode, "--pilot", "--count", args.count, "--hourly-cap", "0.5", "--seed", "317"]
    if args.stage == "plan":
        command.append("--hybrid")
    if args.stage == "isolation":
        command.append("--isolation-only")
    if args.stage == "hybrid":
        env["OPENAI_API_KEY"] = credential("OPENAI_API_KEY")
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
