"""python3 -m unittest discover -s packages/edge/test"""
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

from ousif_edge import checks, scaffold  # noqa: E402


class ChecksTest(unittest.TestCase):
    """Each test breaks one thing in a copy of the example vendor and reads what the check says about it."""

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="ousif-edge-"))
        self.addCleanup(shutil.rmtree, self.folder, True)
        scaffold.example(self.folder)
        self.adapter = self.folder / "adapters/example"

    def edit(self, file: str, change) -> None:
        path = self.adapter / file
        value = json.loads(path.read_text(encoding="utf-8"))
        change(value)
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")

    def findings(self) -> list[str]:
        return checks.problems_of(self.folder, "example")

    def test_the_untouched_example_has_no_findings(self):
        self.assertEqual(self.findings(), [])
        self.assertEqual(checks.vendors_in(self.folder), ["example"])

    def test_a_state_must_be_common_or_start_with_the_vendor_and_be_bound(self):
        self.edit("profiles/rover.device-profile.json", lambda profile: profile["capabilities"]["properties"].extend(["gait", "depth_m"]))
        self.assertEqual(self.findings(), [
            "profiles/rover.device-profile.json：gait 不是通用状态字段，也不是以 example_ 开头的厂商状态",
            "profiles/rover.device-profile.json：gait 没有写进任何一份接口绑定",
            "profiles/rover.device-profile.json：depth_m 没有写进任何一份接口绑定"])
        self.edit("bindings/rover.binding.json", lambda binding: binding["state"].append({"ousif": "gait", "vendor_method": "gait()"}))
        self.assertIn("bindings/rover.binding.json：gait 不是通用状态字段，也不是以 example_ 开头的厂商状态", self.findings())

    def test_the_profile_must_be_the_one_of_this_vendor_model_and_agent(self):
        self.edit("profiles/rover.device-profile.json", lambda profile: profile.update(profile_id="acme-rover"))
        self.assertEqual(self.findings(), ["profiles/rover.device-profile.json：profile_id 须以 example- 开头",
                                           'edge/：没有哪个 *_readonly.py 写着 profile_id = "acme-rover"'])

    def test_the_adapter_and_the_configuration_must_match_the_profile(self):
        self.edit("profiles/rover.device-profile.json", lambda profile: profile["interfaces"].update(adapter_id="acme-adapter"))
        self.edit("edge/config/rover.example.json", lambda config: config.update(profile="../../profiles/other.device-profile.json"))
        self.assertEqual(self.findings(), ["profiles/rover.device-profile.json：interfaces.adapter_id 与读取程序的 adapter_id 不一致",
                                           "edge/config/rover.example.json：没有这个文件，或者它的 profile 不是 rover.device-profile.json"])

    def test_a_simulated_profile_and_a_broken_file_are_named(self):
        def simulate(profile):
            profile.pop("integration")
            profile["security"].update(trust_state="SIMULATED_UNTRUSTED", identity_mode="SIMULATED", profile_signature="UNSIGNED_SIMULATION")
        self.edit("profiles/rover.device-profile.json", simulate)
        self.assertEqual(self.findings(), ["profiles/rover.device-profile.json：security.trust_state 须为 TEST_UNTRUSTED，这里登记的是只读测试的真机"])
        (self.adapter / "bindings/rover.binding.json").write_text("{,}", encoding="utf-8")
        self.assertIn("第 1 行", self.findings()[0])

    def test_format_errors_come_with_the_file_and_the_place(self):
        self.edit("profiles/rover.device-profile.json", lambda profile: profile["safety"].pop("local_safety"))
        self.edit("bindings/rover.binding.json", lambda binding: binding.pop("verify_on_robot"))
        self.assertEqual(self.findings(), ["bindings/rover.binding.json：verify_on_robot：必须填写", "profiles/rover.device-profile.json：safety.local_safety：必须填写"])

    def test_tests_that_fail_or_do_not_exist_are_findings(self):
        test = self.adapter / "edge/test/test_rover.py"
        for other in set(test.parent.glob("test_*.py")) - {test}:
            other.unlink()  # the other models have tests that take seconds
        self.assertIsNone(checks.unit_tests(self.folder, "example"))
        test.write_text(test.read_text(encoding="utf-8").replace('"PATROL"', '"IDLE"'), encoding="utf-8")
        self.assertIn("测试没有通过", checks.unit_tests(self.folder, "example"))
        test.unlink()
        self.assertEqual(checks.unit_tests(self.folder, "example"), "edge/test/：一个测试也没有运行")

    def test_every_open_line_of_another_vendor_is_listed(self):
        scaffold.new(self.folder, "acme", "r2")
        lines = [line for line in checks.problems_of(self.folder, "acme") if line.startswith("profiles/")]
        self.assertEqual(len(lines), 1)
        self.assertRegex(lines[0], r"^profiles/r2\.device-profile\.json：第 \d+(、\d+){7} 行的 TODO 还没有填$")

    def test_a_library_of_the_vendor_inside_the_folder_is_not_read_as_text(self):
        scaffold.new(self.folder, "acme", "r2")
        before = checks.problems_of(self.folder, "acme")
        library = self.folder / "adapters/acme/edge/sdk"
        library.mkdir()
        (library / "libacme.so").write_bytes(b"\x7fELF\xff\xfe TODO \x00")
        (library / "big.log").write_text("TODO\n" * 250_000, encoding="utf-8")
        self.assertEqual(checks.problems_of(self.folder, "acme"), before)


if __name__ == "__main__":
    unittest.main()
