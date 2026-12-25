"""python3 -m unittest discover -s packages/edge/test"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

from ousif_edge import checks, cli, scaffold  # noqa: E402

ENVIRONMENT = {**os.environ, "PYTHONPATH": str(EDGE), "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1"}


class FolderTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="ousif-edge-"))
        self.addCleanup(shutil.rmtree, self.folder, True)

    def command(self, *arguments) -> tuple[int, str, str]:
        """The command line, run in this process."""
        output, errors = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            code = cli.main([*arguments, "--dir", str(self.folder)])
        return code, output.getvalue(), errors.getvalue()

    def agent(self, vendor: str, module: str, model: str, *arguments, **environment):
        adapter = self.folder / "adapters" / vendor
        return subprocess.run([sys.executable, adapter / f"edge/{module}_readonly.py", "--config", adapter / f"edge/config/{model}.example.json", *arguments],
                              capture_output=True, encoding="utf-8", timeout=60, env={**ENVIRONMENT, **environment})


class NewVendorTest(FolderTest):
    def test_a_new_vendor_starts_from_a_working_copy_whose_open_points_are_listed(self):
        code, output, _errors = self.command("new", "acme", "scout-pro")
        self.assertEqual(code, 0)
        self.assertIn("adapters/acme/edge/scout_pro_readonly.py", output)
        adapter = self.folder / "adapters/acme"
        left = [file.relative_to(adapter).as_posix() for file in checks.files_of(adapter)
                if any(word in f"{file}\n{file.read_text(encoding='utf-8')}".replace(".example.json", "").lower() for word in ("example", "rover"))]
        self.assertEqual(left, [], "nothing of the example is left")
        self.assertIsNone(checks.unit_tests(self.folder, "acme"))

        once = self.agent("acme", "scout_pro", "scout-pro", "--once")
        self.assertEqual(json.loads(once.stdout)["battery_percent"], 82, once.stderr)
        unfinished = self.agent("acme", "scout_pro", "scout-pro", "--samples", "1", OUSIF_API_KEY="lab-key")
        self.assertEqual(unfinished.returncode, 2, "a Profile with open points does not register a device")
        self.assertIn("integration.onsite_stop", unfinished.stderr)

        open_points = checks.problems_of(self.folder, "acme")
        self.assertGreaterEqual(len(open_points), 4)
        self.assertTrue(all("TODO" in line for line in open_points), "\n".join(open_points))
        code, output, _errors = self.command("check", "--vendor", "acme")
        self.assertEqual(code, 1)
        self.assertIn("adapters/acme/profiles/scout-pro.device-profile.json：第", output)

    def test_nothing_is_overwritten_and_a_further_model_shares_the_stand_in(self):
        self.assertEqual(self.command("new", "acme", "scout-pro")[0], 0)
        stand_in = self.folder / "adapters/acme/edge/fake_sdk/acme_sdk.py"
        stand_in.write_text(stand_in.read_text(encoding="utf-8") + "# changed by the engineer\n", encoding="utf-8")
        code, _output, errors = self.command("new", "acme", "scout-pro")
        self.assertEqual(code, 1)
        self.assertIn("adapters/acme/profiles/scout-pro.device-profile.json", errors)
        self.assertEqual(self.command("new", "acme", "m2")[0], 0, "a further model of the same vendor")
        self.assertIn("# changed by the engineer", stand_in.read_text(encoding="utf-8"))
        self.assertIsNone(checks.unit_tests(self.folder, "acme"))

    def test_names_that_cannot_be_file_and_module_names_are_refused(self):
        for names in (["Acme", "r2"], ["acme-robotics", "r2"], ["acme", "2r"], ["example", "r2"], ["a", "r2"]):
            self.assertEqual(self.command("new", *names)[0], 1, " ".join(names))
        with self.assertRaises(scaffold.Refused):
            scaffold.new(self.folder, "acme", "r2", "telepathy")
        self.assertFalse((self.folder / "adapters").exists())

    def test_every_kind_of_interface_yields_files_that_run_and_only_lack_the_facts(self):
        for name in scaffold.KINDS:
            with self.subTest(interface=name):
                scaffold.new(self.folder, "acme", f"m-{name}", name)
        self.assertIsNone(checks.unit_tests(self.folder, "acme"))
        open_points = checks.problems_of(self.folder, "acme")
        self.assertTrue(open_points and all("TODO" in line for line in open_points), "\n".join(open_points))


class ExampleTest(FolderTest):
    def test_the_example_vendor_is_complete_and_passes_every_check(self):
        code, output, _errors = self.command("example")
        self.assertEqual(code, 0)
        self.assertIn("adapters/example/edge/rover_readonly.py", output)
        self.assertEqual(self.command("check")[0], 0)
        self.assertEqual(json.loads(self.agent("example", "rover", "rover", "--once").stdout)["system_mode"], "PATROL")
        for model in ("drone", "agv", "helper"):
            self.assertEqual(json.loads(self.agent("example", model, model, "--once").stdout)["warnings"], ["SIMULATED_SOURCE"], model)

    def test_the_example_can_be_asked_for_again_and_a_changed_file_is_never_overwritten(self):
        self.command("example")
        profile = self.folder / "adapters/example/profiles/rover.device-profile.json"
        profile.unlink()
        code, output, _errors = self.command("example")
        self.assertEqual((code, "adapters/example/profiles/rover.device-profile.json" in output, "rover_readonly.py" in output.split("用模拟")[0]), (0, True, False))
        code, output, _errors = self.command("example")
        self.assertEqual((code, "已经齐全" in output), (0, True))
        profile.write_text(profile.read_text(encoding="utf-8").replace("example-rover-lab-01", "my-rover"), encoding="utf-8")
        binding = self.folder / "adapters/example/bindings/rover.binding.json"
        binding.unlink()
        code, _output, errors = self.command("example")
        self.assertEqual((code, "profiles/rover.device-profile.json" in errors, binding.exists()), (1, True, False))

    def test_the_check_says_when_there_is_nothing_to_check(self):
        code, _output, errors = self.command("check")
        self.assertEqual(code, 2)
        self.assertIn("ousif-edge new", errors)
        self.command("example")
        self.assertEqual(self.command("check", "--vendor", "acme")[0], 2)


if __name__ == "__main__":
    unittest.main()
