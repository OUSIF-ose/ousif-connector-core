"""Readers for devices that speak a standard protocol: MAVLink, VDA 5050, ROS 2.

A vendor whose device speaks one of them writes no reading code. `ousif-edge new <vendor> <model> --interface <protocol>`
creates a reader that is a few lines long, and the rest is configuration. All three only listen: the modules contain
no code that could send a command to a device.
"""
from __future__ import annotations

import re
import threading
import time

from .. import ConfigError, Reader


class Latest:
    """The newest message of each kind and when it arrived. A receiving thread fills it; the agent reads it."""

    def __init__(self):
        self._lock = threading.Lock()
        self._items: dict = {}

    def put(self, key, message) -> None:
        with self._lock:
            self._items[key] = (time.monotonic(), message)

    def get(self, key, max_age_s: float):
        """The message, or None if there is none or it is older than max_age_s: an old value is not a current state."""
        with self._lock:
            item = self._items.get(key)
        return item[1] if item and time.monotonic() - item[0] <= max_age_s else None

    def keys(self, max_age_s: float) -> list:
        now = time.monotonic()
        with self._lock:
            return [key for key, (arrived, _message) in self._items.items() if now - arrived <= max_age_s]

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


def number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


class ProtocolReader(Reader):
    """What the three readers share: where their settings are, how vendor states are named, and a place for more states."""

    settings_key = ""  # the part of the configuration file that belongs to this reader, usually the model

    def __init__(self, config: dict):
        super().__init__(config)
        if self.settings_key not in config or not isinstance(config[self.settings_key], dict):
            raise ConfigError(f"配置文件缺少 {self.settings_key} 一节")
        self.settings: dict = config[self.settings_key]
        self.prefix = re.split(r"[-._]", self.profile_id)[0] + "_"  # a state that the common table lacks starts with the vendor
        self.latest = Latest()

    def setting(self, name: str, default=None):
        """A setting of this reader; without a default it must be in the configuration file."""
        if name not in self.settings and default is None:
            raise ConfigError(f"配置文件的 {self.settings_key} 一节缺少 {name}")
        return self.settings.get(name, default)

    def vendor_state(self, fresh) -> dict:
        """States that only this vendor has. Override it; `fresh(kind)` returns a current message or None."""
        return {}
