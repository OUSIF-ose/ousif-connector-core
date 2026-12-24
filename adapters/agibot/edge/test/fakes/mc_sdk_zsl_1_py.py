"""Stands in for the vendor SDK in tests. Any function that is not read-only fails the test."""
import os

STATE = {"connected": True, "battery": 76, "mode": 51}


class HighLevel:
    def initRobot(self, local_ip, local_port, dog_ip="192.168.234.1"):
        assert isinstance(local_port, int)
        self.addresses = (local_ip, local_port, dog_ip)

    def checkConnect(self):
        return STATE["connected"] and os.environ.get("FAKE_D1_OFFLINE") != "1"

    def getBatteryPower(self):
        return STATE["battery"]

    def getCurrentCtrlmode(self):
        return STATE["mode"]

    def getRPY(self):
        return [0.01, -0.02, 1.5]

    def getBodyVelocity(self):
        return [0.0, 0.0, 0.0]

    def getPosition(self):
        return [0.0, 0.0, 0.08]

    def __getattr__(self, name):
        raise AssertionError(f"the read-only agent called {name}")
