"""Helpers for the tests of a reader, the same for every vendor. `ousif-edge new` creates a test file that uses them."""
import io
import json
import threading
import time
import unittest
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import ousif_edge as edge


class StubConnector:
    """A connector that keeps what it receives. `answers` overrides the next replies: a status, or "garbage" or "cut" for a broken one.

    Like the real one, it lists the devices with their health, shows a device offline when it has not reported for
    `offline_after_s`, and refuses commands and leases for physical devices unless `refuses` is set to False.
    """

    def __init__(self):
        self.requests, self.answers = [], []
        self.api_key, self.simulation_only, self.refuses, self.offline_after_s = "lab-key", False, True, 15.0
        self.devices: dict[str, dict] = {}
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def reply(self, status, value):
                text = json.dumps(value).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(text)))
                self.end_headers()
                self.wfile.write(text)

            def do_GET(self):
                if self.path == "/healthz":
                    return self.reply(200, {"ok": True, "version": "stub", "simulation_only": stub.simulation_only})
                if self.headers.get("X-API-Key") != stub.api_key:
                    return self.reply(401, {"error": {"code": "UNAUTHORIZED", "message": "测试"}})
                now = time.monotonic()
                listed = [{**device["body"], "access": "READ_ONLY", "health": "ONLINE" if now - device["seen"] <= stub.offline_after_s else "OFFLINE",
                           "telemetry": device["state"]} for device in stub.devices.values()]
                self.reply(200, {"data": listed})

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                stub.requests.append((self.path, self.headers.get("X-API-Key"), body))
                kind = self.path.rsplit("/", 1)[1]
                if kind in ("tasks", "leases") and stub.refuses and not stub.answers:
                    return self.reply(409, {"error": {"code": "LIVE_CONTROL_UNAVAILABLE", "message": "测试"}})
                if kind == "devices" and not stub.answers:
                    stub.devices[body["device_id"]] = {"body": body, "seen": -1e9, "state": {}}
                elif kind == "telemetry" and body.get("device_id") in stub.devices and not stub.answers:
                    stub.devices[body["device_id"]].update(seen=time.monotonic(), state=body["payload"])
                status = stub.answers.pop(0) if stub.answers else 200
                if status in ("garbage", "cut"):  # a connector that is restarted in the middle of a reply
                    self.wfile.write(b"not http\r\n\r\n" if status == "garbage" else b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{")
                    self.close_connection = True
                    return
                text = json.dumps({"data": {}} if status < 400 else {"error": {"code": "TEST", "message": "测试"}}).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(text)))
                self.end_headers()
                self.wfile.write(text)

            def log_message(self, *_args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def paths(self):
        return [path.rsplit("/", 1)[1] for path, _key, _body in self.requests]

    def states(self):
        return [body["payload"] for path, _key, body in self.requests if path.endswith("/telemetry")]


class ReaderTest(unittest.TestCase):
    """Set `adapter` to the vendor folder. Every test gets a stub connector; the log of the agent is in self.output."""

    adapter: Path

    def setUp(self):
        self.stub = StubConnector()
        self.addCleanup(self.stub.close)
        self.output = io.StringIO()
        silence = redirect_stdout(self.output)
        silence.__enter__()
        self.addCleanup(silence.__exit__, None, None, None)

    def profile(self, model: str) -> dict:
        return edge.load_json(self.adapter / "profiles" / f"{model}.device-profile.json", "Profile")

    def config(self, model: str) -> dict:
        file = self.adapter / "edge/config" / f"{model}.example.json"
        return {**edge.load_json(file, "config"), "folder": str(file.parent)}

    def agent(self, reader: edge.Reader, model: str, **options) -> edge.Agent:
        reader.connect()
        self.addCleanup(reader.close)
        body = edge.registration(self.profile(model), reader)
        return edge.Agent(edge.Connector(self.stub.url, "demo", "lab-key"), body, reader, 0.01, **options)

    def assert_fits(self, reader: edge.Reader, model: str, expected=()):
        """The state uses the common names and units, and the Profile declares it; `expected` lists known exceptions."""
        self.assertEqual(edge.remarks(edge.tidy(reader.read()), self.profile(model)), list(expected))
