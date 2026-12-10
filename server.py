"""Local server for the UK rainfall radar.

Serves this folder and reverse-geocodes map clicks through Nominatim.
Nominatim requires an identifying User-Agent, which a browser cannot set.

    py -3 server.py
    py -3 server.py 8765
"""

from __future__ import annotations

import json
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NOMINATIM = "https://nominatim.openstreetmap.org/reverse"
USER_AGENT = "Weatherview/1.0 (personal UK rainfall radar; local use)"

_lock = threading.Lock()
_last_lookup = 0.0
_cache: dict[tuple[float, float], tuple[float, dict]] = {}


def _place_name(address: dict, data: dict) -> str:
    for key in (
        "city",
        "town",
        "village",
        "hamlet",
        "suburb",
        "neighbourhood",
        "municipality",
        "county",
    ):
        value = address.get(key)
        if value:
            return value
    return data.get("name") or "Unnamed place"


def _region(address: dict, name: str) -> str:
    parts: list[str] = []
    for key in ("suburb", "city", "town", "village", "county", "state"):
        value = address.get(key)
        if value and value != name and value not in parts:
            parts.append(value)
    country = address.get("country")
    if country and country not in parts:
        parts.append(country)
    return ", ".join(parts[:3])


def reverse_geocode(lat: float, lon: float) -> dict:
    """Look up a place name, with a 1 request/second cap and a short cache."""
    global _last_lookup
    key = (round(lat, 3), round(lon, 3))
    with _lock:
        cached = _cache.get(key)
        if cached and time.time() - cached[0] < 600:
            return cached[1]
        wait = 1.05 - (time.time() - _last_lookup)
        if wait > 0:
            time.sleep(wait)
        _last_lookup = time.time()

    query = urllib.parse.urlencode(
        {
            "format": "jsonv2",
            "lat": f"{lat:.5f}",
            "lon": f"{lon:.5f}",
            "zoom": 14,
            "addressdetails": 1,
        }
    )
    request = urllib.request.Request(
        f"{NOMINATIM}?{query}",
        headers={"User-Agent": USER_AGENT, "Accept-Language": "en-GB"},
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        payload = json.loads(response.read(1_000_000).decode("utf-8"))

    address = payload.get("address") or {}
    name = _place_name(address, payload)
    result = {"name": name, "region": _region(address, name)}
    with _lock:
        _cache[key] = (time.time(), result)
        if len(_cache) > 300:
            _cache.clear()
            _cache[key] = (time.time(), result)
    return result


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/reverse":
            self._reverse(parsed.query)
            return
        if parsed.path.startswith("/api/"):
            self.send_error(404)
            return
        super().do_GET()

    def _reverse(self, query: str):
        params = urllib.parse.parse_qs(query)
        try:
            lat = float(params["lat"][0])
            lon = float(params["lon"][0])
        except (KeyError, ValueError, IndexError):
            self._send_json(400, {"error": "lat and lon are required numbers"})
            return
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            self._send_json(400, {"error": "lat or lon is out of range"})
            return
        try:
            result = reverse_geocode(lat, lon)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as error:
            print(f"reverse geocode failed: {error}", file=sys.stderr)
            self._send_json(502, {"error": "place lookup failed"})
            return
        self._send_json(200, result)

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "private, max-age=60")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        if args and str(args[0]).startswith("GET /api/"):
            super().log_message(format, *args)
        elif args and str(args[1]) not in {"200", "304"}:
            super().log_message(format, *args)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"UK radar at http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
