"""Exercise pilot routing without querying a real keychain or launching Node."""
import subprocess
import unittest
from unittest.mock import patch

import pilot


class KeychainTest(unittest.TestCase):
    def run_stage(self, stage, *flags):
        with patch.object(pilot.sys, "platform", "darwin"), \
             patch.object(pilot.sys, "argv", ["pilot.py", stage, "--keychain", *flags]), \
             patch.dict(pilot.os.environ, {"PATH": ".:/usr/bin:/bin", "OPENAI_API_KEY": "stale"}, clear=True), \
             patch.object(pilot.shutil, "which", return_value="/usr/bin/node") as which, \
             patch.object(pilot.os, "chdir"), patch.object(pilot.os, "execvpe") as launch, \
             patch.object(subprocess, "run", side_effect=[subprocess.CompletedProcess([], 0, value) for value in (b"mockA", b"mockB")]) as read:
            pilot.main()
            which.assert_called_once_with("node", path="/usr/bin:/bin")
            return read, launch

    def test_plan_only_reads_compute(self):
        read, launch = self.run_stage("plan")
        self.assertIn("sandbox-royale-compute", read.call_args.args[0])
        self.assertEqual(read.call_count, 1)
        self.assertEqual(launch.call_args.args[2], {"PATH": ".:/usr/bin:/bin", "COMPUTE_API_KEY": "mockA"})

    def test_auth_uses_only_openai_from_login_keychain(self):
        read, launch = self.run_stage("auth")
        read.assert_called_once()
        args = read.call_args.args[0]
        self.assertIn("sandbox-royale-openai", args)
        self.assertEqual(args[-1], str(pilot.Path.home() / "Library/Keychains/login.keychain-db"))
        node, command, env = launch.call_args.args
        self.assertEqual(command, [node, "cloud/auth.mjs"])
        self.assertEqual(env, {"PATH": ".:/usr/bin:/bin", "OPENAI_API_KEY": "mockA"})

    def test_auth_accepts_environment_without_reading_keychain(self):
        with patch.object(pilot.sys, "argv", ["pilot.py", "auth"]), \
             patch.dict(pilot.os.environ, {"PATH": "/bin", "OPENAI_API_KEY": "mockB",
                                           "COMPUTE_API_KEY": "unused"}, clear=True), \
             patch.object(pilot, "keychain_value") as read, patch.object(pilot.os, "chdir"), \
             patch.object(pilot.os, "execvpe") as launch:
            pilot.main()
            read.assert_not_called()
            launch.assert_called_once_with("node", ["node", "cloud/auth.mjs"],
                                           {"PATH": "/bin", "OPENAI_API_KEY": "mockB"})

    def test_hybrid_keeps_credentials_out_of_arguments(self):
        read, launch = self.run_stage("hybrid", "--count", "16", "--approve-cost")
        self.assertEqual(read.call_count, 2)
        self.assertIn("sandbox-royale-openai", read.call_args.args[0])
        _, command, env = launch.call_args.args
        for value in ("mockA", "mockB"):
            self.assertFalse(any(value in arg for arg in command))
        self.assertEqual(env["COMPUTE_API_KEY"], "mockA")
        self.assertEqual(env["OPENAI_API_KEY"], "mockB")

    def test_checkout_node_is_rejected(self):
        with patch.object(pilot.shutil, "which", return_value=str(pilot.ROOT / "node")):
            with self.assertRaises(SystemExit):
                pilot.keychain_node()

    def test_denied_access_cannot_fall_back_to_environment(self):
        with patch.object(pilot.sys, "platform", "darwin"), \
             patch.dict(pilot.os.environ, {"OPENAI_API_KEY": "stale"}), \
             patch.object(subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["fixture"])):
            with self.assertRaisesRegex(SystemExit, "^Cannot read sandbox-royale-openai"):
                pilot.credential("OPENAI_API_KEY", True)


if __name__ == "__main__":
    unittest.main()
