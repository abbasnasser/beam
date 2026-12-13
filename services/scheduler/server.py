"""
Internal HTTP wrapper around the solver. Bind to localhost only and always set
SCHEDULER_TOKEN; the Next.js app sends it in the X-Scheduler-Token header.
"""

from __future__ import annotations

import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from solver import ProblemError, solve

MAX_BODY = 2 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    server_version = "ShiftPayScheduler/1"

    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/healthz":
            self._send(200, {"ok": True})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        expected = os.environ.get("SCHEDULER_TOKEN", "")
        given = self.headers.get("X-Scheduler-Token", "")
        if not expected or not hmac.compare_digest(given, expected):
            self._send(401, {"error": "unauthorized"})
            return
        if self.path != "/v1/solve":
            self._send(404, {"error": "not found"})
            return
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > MAX_BODY:
            self._send(400, {"error": "body is missing or too large"})
            return
        try:
            problem = json.loads(self.rfile.read(length))
            result = solve(problem)
        except (ValueError, KeyError, TypeError) as error:
            self._send(400, {"error": str(error) or "invalid problem"})
            return
        self._send(200, result)

    def log_message(self, fmt: str, *args) -> None:  # keep logs free of request bodies
        return


def main() -> None:
    port = int(os.environ.get("SCHEDULER_PORT", "8001"))
    host = os.environ.get("SCHEDULER_HOST", "127.0.0.1")
    ThreadingHTTPServer((host, port), Handler).serve_forever()


if __name__ == "__main__":
    main()
