"""python3 -m unittest discover -s packages/edge/test"""
import copy
import sys
import unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

from ousif_edge import load_json  # noqa: E402
from ousif_edge.checks import schema  # noqa: E402
from ousif_edge.schema import Schema, SchemaNotSupported, problems, same  # noqa: E402

EXAMPLE = EDGE / "ousif_edge/templates/adapters/example"


class SchemaTest(unittest.TestCase):
    def setUp(self):
        self.profile = load_json(EXAMPLE / "profiles/rover.device-profile.json", "Profile")
        self.binding = load_json(EXAMPLE / "bindings/rover.binding.json", "binding")

    def change(self, edit) -> list[str]:
        candidate = copy.deepcopy(self.profile)
        edit(candidate)
        return schema("device-profile").problems(candidate)

    def test_the_files_of_the_example_fit(self):
        self.assertEqual(schema("device-profile").problems(self.profile), [])
        self.assertEqual(schema("binding").problems(self.binding), [])

    def test_a_finding_names_the_place_and_what_to_write(self):
        self.assertEqual(self.change(lambda p: p["safety"].pop("local_safety")), ["safety.local_safety：必须填写"])
        self.assertEqual(self.change(lambda p: p.update(password="x")), ["password：格式里没有这一项"])
        self.assertEqual(self.change(lambda p: p["security"].update(credential_fields_allowed=True)), ["security.credential_fields_allowed：只能是 false，现在是 true"])
        self.assertIn("capabilities.actions[1]：只能是 \"status.query\"，现在是 \"robot.stand\"", self.change(lambda p: p["capabilities"].update(actions=["status.query", "robot.stand"])))
        self.assertEqual(self.change(lambda p: p["interfaces"].update(endpoint="sim://rover")), ["interfaces.endpoint：不允许以 sim: 开头，现在是 \"sim://rover\""])
        self.assertEqual(self.change(lambda p: p.pop("integration")), ["integration：必须填写"])
        self.assertTrue(self.change(lambda p: p.update(profile_id="Rover 1"))[0].startswith("profile_id：写法不符合"))

    def test_a_physical_and_a_simulated_device_follow_different_rules(self):
        def simulated(profile):
            profile["security"].update(trust_state="SIMULATED_UNTRUSTED", identity_mode="SIMULATED", profile_signature="UNSIGNED_SIMULATION")
            profile["interfaces"]["endpoint"] = "sim://rover"
        self.assertEqual(self.change(simulated), ["integration：这里不允许出现"])
        self.assertEqual(self.change(lambda p: (simulated(p), p.pop("integration"))), [])

    def test_a_binding_entry_names_one_vendor_interface(self):
        self.binding["state"][0].pop("vendor_method")
        self.assertEqual(schema("binding").problems(self.binding), ["state[0]：须填写 vendor_method、vendor_topic、vendor_service、vendor_interface 之一"])

    def test_equality_is_that_of_json(self):
        self.assertTrue(same(1, 1.0) and same({"a": [1, "x"]}, {"a": [1.0, "x"]}))
        self.assertFalse(same(True, 1) or same("1", 1) or same([1], [1, 1]) or same(None, False))
        self.assertEqual(problems([1, True, 1.0], {"uniqueItems": True}), ["整个文件：有重复的项"])
        self.assertEqual(problems([1, True, "1"], {"uniqueItems": True}), [])
        self.assertEqual(problems(True, {"type": "integer"}), ["整个文件：应为整数，现在是 true"])
        self.assertEqual(problems(3.0, {"type": "integer"}), [])

    def test_a_pattern_means_what_it_means_to_ajv(self):
        self.assertEqual(problems("1.2.3", {"pattern": "^\\d+\\.\\d+\\.\\d+$"}), [])
        self.assertTrue(problems("1.2.3\n", {"pattern": "^\\d+\\.\\d+\\.\\d+$"}))
        self.assertTrue(problems("１.2.3", {"pattern": "^\\d+\\.\\d+\\.\\d+$"}), "a full-width digit is not \\d")

    def test_a_schema_with_an_unknown_part_is_refused_even_where_no_document_reaches(self):
        for unknown in ({"format": "date"}, {"if": {"const": 1}, "else": {"patternProperties": {}}}, {"properties": {"a": {"items": [{}]}}},
                        {"$ref": "other.json#/x"}, {"anyOf": [{"pattern": "^a$|^b$"}]}):
            with self.assertRaises(SchemaNotSupported, msg=unknown):
                Schema(unknown)
        # Patterns that Python and JavaScript read differently, or that this validator has not been compared on.
        for pattern in ("a.b", "\\s+", "^\\S+$", "(?=a)b", "^a\\b", "[\\s]", "^.*$", "a$b", "\\$", "é"):
            with self.assertRaises(SchemaNotSupported, msg=pattern):
                Schema({"pattern": pattern})
        for pattern in ("^[a-z][a-z0-9_.-]{2,127}$", "^\\d+\\.\\d+\\.\\d+$", "^sim:", "^(MTLS|API)_[A-Z]+$", "[^a-z]", "^v\\d{1,3}(-rc)?$"):
            Schema({"pattern": pattern})
        Schema({"x-unit": "m", "title": "annotations are fine", "$defs": {"a": {"type": "string"}}, "items": {"$ref": "#/$defs/a"}})


if __name__ == "__main__":
    unittest.main()
