"""A small JSON Schema validator for the three formats of an adapter: Device Profile, interface binding, common state fields.

It knows the keywords that those schemas use and refuses a schema with any other keyword, so a keyword added to a schema
later cannot go unchecked. packages/edge/test compares its verdicts with those of Ajv. Standard library only.
"""
from __future__ import annotations

import functools
import json
import re

ANNOTATIONS = {"$schema", "$id", "$comment", "$defs", "title", "description", "examples", "default"}
KEYWORDS = {"$ref", "type", "const", "enum", "minLength", "maxLength", "pattern", "minimum", "maximum", "exclusiveMinimum",
            "minItems", "maxItems", "uniqueItems", "items", "required", "properties", "additionalProperties", "propertyNames",
            "allOf", "anyOf", "not", "if", "then", "else"}
KINDS = {"object": "对象", "array": "列表", "string": "文字", "number": "数字", "integer": "整数", "boolean": " true 或 false", "null": "null"}
PLAIN = {"object": dict, "array": list, "string": str, "boolean": bool, "null": type(None)}


class SchemaNotSupported(Exception):
    """The schema uses something this validator does not know. It must be extended before the schema can be used."""


def is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def is_kind(value, kind: str) -> bool:
    if kind == "number":
        return is_number(value)
    if kind == "integer":
        return is_number(value) and float(value).is_integer()
    return isinstance(value, PLAIN[kind])


def same(one, other) -> bool:
    """Equality as JSON Schema defines it: true is not 1, and 1 equals 1.0."""
    if isinstance(one, bool) or isinstance(other, bool):
        return isinstance(one, bool) and isinstance(other, bool) and one == other
    if is_number(one) and is_number(other):
        return one == other
    if type(one) is not type(other):
        return False
    if isinstance(one, dict):
        return one.keys() == other.keys() and all(same(one[name], other[name]) for name in one)
    if isinstance(one, list):
        return len(one) == len(other) and all(map(same, one, other))
    return one == other


def show(value) -> str:
    text = json.dumps(value, ensure_ascii=False)
    return text if len(text) <= 60 else text[:57] + "…"


# The part of the pattern language that means the same to Python and to JavaScript, which Ajv uses: an optional ^, then
# plain characters, \d \w \. \\ \-, classes, counts, groups and alternatives, and an optional $ at the very end.
PORTABLE = re.compile(r"\^?(?:[A-Za-z0-9_:/ -]|\\[dw.\\-]|\[\^?(?:[^\]\\^]|\\[dw.\\\]-])+\]|\{\d+(?:,\d*)?\}|[+*?()|])*\$?")


@functools.lru_cache(maxsize=None)
def expression(pattern: str) -> re.Pattern:
    """The pattern as Ajv reads it: \\d and \\w are ASCII, and $ is the end of the text, not the place before a last line break."""
    if not PORTABLE.fullmatch(pattern):
        raise SchemaNotSupported(f"pattern outside the part that Python and JavaScript read alike: {pattern}")
    return re.compile(pattern[:-1] + r"\Z" if pattern.endswith("$") else pattern, re.ASCII)


def resolve(root: dict, reference: str):
    target = root
    for part in reference[2:].split("/"):
        target = target[part.replace("~1", "/").replace("~0", "~")]
    return target


def join(path: str, name) -> str:
    if isinstance(name, int):
        return f"{path}[{name}]"
    return f"{path}.{name}" if path else str(name)


def ensure_supported(schema, where: str = "#") -> None:
    """Raises SchemaNotSupported if any part of the schema, also one that a given document never reaches, is unknown."""
    if isinstance(schema, bool):
        return
    if not isinstance(schema, dict):
        raise SchemaNotSupported(f"{where} is not a schema")
    unknown = sorted(name for name in schema if name not in KEYWORDS and name not in ANNOTATIONS and not name.startswith("x-"))
    if unknown:
        raise SchemaNotSupported(f"keyword {', '.join(unknown)} at {where}")
    if isinstance(schema.get("items"), list):
        raise SchemaNotSupported(f"items as a list at {where}")
    if "pattern" in schema:
        expression(schema["pattern"])
    if "$ref" in schema and not schema["$ref"].startswith("#/"):
        raise SchemaNotSupported(f"$ref to another document at {where}: {schema['$ref']}")
    for keyword in ("properties", "$defs"):
        for name, part in schema.get(keyword, {}).items():
            ensure_supported(part, f"{where}/{keyword}/{name}")
    for keyword in ("items", "additionalProperties", "propertyNames", "not", "if", "then", "else"):
        if keyword in schema:
            ensure_supported(schema[keyword], f"{where}/{keyword}")
    for keyword in ("allOf", "anyOf"):
        for index, part in enumerate(schema.get(keyword, [])):
            ensure_supported(part, f"{where}/{keyword}/{index}")


class Schema:
    """A schema that is known to be fully supported. problems(document) lists what does not fit; an empty list means it fits."""

    def __init__(self, document: dict):
        ensure_supported(document)
        self.document = document

    def problems(self, value) -> list[str]:
        return problems(value, self.document)


def problems(value, schema, root=None, path: str = "") -> list[str]:
    """What does not fit the schema, one line per finding, in words for the engineer who wrote the file. Empty: it fits."""
    root = schema if root is None else root
    where = path or "整个文件"
    if schema is True:
        return []
    if schema is False:
        return [f"{where}：这里不允许出现"]
    found: list[str] = []
    if "$ref" in schema:
        found += problems(value, resolve(root, schema["$ref"]), root, path)
    if "type" in schema:
        kinds = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(is_kind(value, kind) for kind in kinds):
            return found + [f"{where}：应为{'或'.join(KINDS[kind] for kind in kinds)}，现在是 {show(value)}"]
    if "const" in schema and not same(value, schema["const"]):
        found.append(f"{where}：只能是 {show(schema['const'])}，现在是 {show(value)}")
    if "enum" in schema and not any(same(value, allowed) for allowed in schema["enum"]):
        found.append(f"{where}：只能是 {'、'.join(map(show, schema['enum']))} 之一，现在是 {show(value)}")
    if isinstance(value, str):
        if len(value) < schema.get("minLength", 0):
            found.append(f"{where}：不能为空" if not value else f"{where}：至少 {schema['minLength']} 个字符，现在是 {show(value)}")
        if len(value) > schema.get("maxLength", len(value)):
            found.append(f"{where}：最多 {schema['maxLength']} 个字符，现在有 {len(value)} 个")
        if "pattern" in schema and not expression(schema["pattern"]).search(value):
            found.append(f"{where}：写法不符合 {schema['pattern']}，现在是 {show(value)}")
    if is_number(value):
        if "minimum" in schema and value < schema["minimum"]:
            found.append(f"{where}：应不小于 {schema['minimum']:g}，现在是 {value}")
        if "maximum" in schema and value > schema["maximum"]:
            found.append(f"{where}：应不大于 {schema['maximum']:g}，现在是 {value}")
        if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
            found.append(f"{where}：应大于 {schema['exclusiveMinimum']:g}，现在是 {value}")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0):
            found.append(f"{where}：至少 {schema['minItems']} 项，现在有 {len(value)} 项")
        if len(value) > schema.get("maxItems", len(value)):
            found.append(f"{where}：最多 {schema['maxItems']} 项，现在有 {len(value)} 项")
        if schema.get("uniqueItems") and any(same(item, earlier) for index, item in enumerate(value) for earlier in value[:index]):
            found.append(f"{where}：有重复的项")
        if "items" in schema:
            for index, item in enumerate(value):
                found += problems(item, schema["items"], root, join(path, index))
    if isinstance(value, dict):
        declared = schema.get("properties", {})
        found += [f"{join(path, name)}：必须填写" for name in schema.get("required", []) if name not in value]
        for name, item in value.items():
            if name in declared:
                found += problems(item, declared[name], root, join(path, name))
            elif schema.get("additionalProperties", True) is False:
                found.append(f"{join(path, name)}：格式里没有这一项")
            elif "additionalProperties" in schema:
                found += problems(item, schema["additionalProperties"], root, join(path, name))
            if "propertyNames" in schema:
                found += problems(name, schema["propertyNames"], root, f"{join(path, name)} 这个名称")
    for part in schema.get("allOf", []):
        found += problems(value, part, root, path)
    if "anyOf" in schema and all(problems(value, part, root, path) for part in schema["anyOf"]):
        names = [part.get("required") for part in schema["anyOf"] if isinstance(part, dict)]
        simple = len(names) == len(schema["anyOf"]) and all(part and len(part) == 1 for part in names)
        found.append(f"{where}：须填写 {'、'.join(part[0] for part in names)} 之一" if simple else f"{where}：不符合任何一种允许的写法")
    if "not" in schema and not problems(value, schema["not"], root, path):
        rule = schema["not"]
        found.append(f"{where}：不允许以 {rule['pattern'].lstrip('^')} 开头，现在是 {show(value)}" if isinstance(rule, dict) and set(rule) == {"pattern"} and rule["pattern"].startswith("^")
                     else f"{where}：不允许这种写法")
    if "if" in schema:
        branch = "else" if problems(value, schema["if"], root, path) else "then"
        if branch in schema:
            found += problems(value, schema[branch], root, path)
    return found
