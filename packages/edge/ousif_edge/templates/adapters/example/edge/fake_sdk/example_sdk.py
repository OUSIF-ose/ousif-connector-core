"""Stands in for a vendor SDK: a rover that drives slowly around a circle and never needs charging.

Like many SDKs it uses its own units (battery 0 to 1, km/h, degrees) and offers motion functions next to the reading
ones. Tests change STATE to simulate a fault.
"""
import math
import time

SIMULATED = True  # the agent marks every state that it reads from this module with the warning SIMULATED_SOURCE
STATE = {"reachable": True, "connected": True, "battery": 0.82, "mode": "PATROL", "alerts": [], "tray_open": False}
RADIUS_M = 5.0
SPEED_KMH = 1.8


class Rover:
    def __init__(self):
        self.started = time.monotonic()

    def is_connected(self):
        return STATE["connected"]

    def battery(self):
        return STATE["battery"]

    def speed(self):
        return SPEED_KMH

    def pose(self):
        angle = (time.monotonic() - self.started) * SPEED_KMH / 3.6 / RADIUS_M
        heading = math.degrees(angle + math.pi / 2)
        return RADIUS_M * math.cos(angle), RADIUS_M * math.sin(angle), (heading + 180) % 360 - 180

    def mode(self):
        return STATE["mode"]

    def alerts(self):
        return STATE["alerts"]

    def tray_is_open(self):
        return STATE["tray_open"]

    def disconnect(self):
        pass

    def drive(self, speed_kmh, turn_deg_s):
        raise AssertionError("a read-only agent must never call this")

    def stop(self):
        raise AssertionError("a read-only agent must never call this")


def connect(address, timeout_s=10):
    """Returns None if the device does not answer, as many SDKs do."""
    return Rover() if STATE["reachable"] else None
