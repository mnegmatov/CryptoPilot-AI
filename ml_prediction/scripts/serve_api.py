"""Lightweight local Python HTTP inference server for CryptoPilot AI ML Prediction Lab."""

from __future__ import annotations

import argparse
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.scripts.predict_live import ALLOWED_SYMBOLS, predict_next_hour
from ml_prediction.src.data_collection import normalize_symbol


class MLHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self._send_json(200, {"status": "ok", "service": "cryptopilot-ml-lab"})
            return

        if parsed.path == "/predict":
            qs = parse_qs(parsed.query)
            sym = normalize_symbol(qs.get("symbol", ["BTCUSDT"])[0])
            if sym not in ALLOWED_SYMBOLS:
                self._send_json(400, {"success": False, "error": f"Unsupported symbol: {sym}"})
                return
            try:
                result = predict_next_hour(sym)
                self._send_json(200, {"success": True, **result})
            except Exception as exc:
                self._send_json(500, {"success": False, "error": str(exc)})
            return

        self._send_json(404, {"success": False, "error": "Not found"})

    def log_message(self, format: str, *args: object) -> None:
        return


def main() -> None:
    parser = argparse.ArgumentParser(description="Start local CryptoPilot ML Prediction Lab API.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), MLHandler)
    print(f"CryptoPilot ML Lab API listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()


if __name__ == "__main__":
    main()
