#!/usr/bin/env python3
"""
Minimal local helper for Nicholas Command Hub.
Contract:
  - GET  /status  -> helper health, honest system telemetry (or unavailable fields)
  - POST /action  -> { "action": "lock" | "backup" | "pause_web" | "resume_web" | "game_on" | "game_off" }
                     returns { ok, action, message }
  - POST /elon/ask        -> { "message": "..." }  proxied to the Elon relay, returns { ok, id } or { ok:false, state, error }
  - GET  /elon/reply?id=  -> 200 { ok, reply, ts } | 202 { pending:true } | error { ok:false, state, error }
    Relay URL + hub token are read per request from helper/elon-config.json (so a new tunnel URL needs no restart).

Zero external dependencies (Python 3 stdlib only).
Default URL: http://127.0.0.1:8765
"""

import argparse
import ctypes
import datetime
import json
import os
import platform
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo

# Use the OS certificate store (Windows) for HTTPS; Python's bundled store on Nicholas's PC fails with "certificate has expired".
try:
    import truststore
    truststore.inject_into_ssl()
except Exception:
    pass

CT_TZ = ZoneInfo("America/Chicago")

STATE = {
    "game_mode": False,
    "web_paused": False,
    "backup": None,
}

CONFIG = {
    "backup_src": os.environ.get("HUB_BACKUP_SRC", ""),
    "backup_dst": os.environ.get("HUB_BACKUP_DST", ""),
}


def now_ct_iso() -> str:
    return datetime.datetime.now(CT_TZ).strftime("%Y-%m-%d %H:%M:%S CT")


def read_linux_telemetry():
    unavailable = []
    cpu_load = None
    ram_used_gb = None
    ram_pct = None
    gpu = None

    try:
        def read_cpu():
            with open("/proc/stat", "r", encoding="utf-8") as f:
                parts = f.readline().split()[1:]
            vals = [int(x) for x in parts]
            idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
            total = sum(vals)
            return idle, total

        i1, t1 = read_cpu()
        time.sleep(0.08)
        i2, t2 = read_cpu()
        dt = t2 - t1
        if dt > 0:
            cpu_load = round(100.0 * (1.0 - (i2 - i1) / dt))
    except Exception:
        unavailable.append("cpu_load")

    try:
        meminfo = {}
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                k, v = line.split(":", 1)
                meminfo[k.strip()] = int(v.strip().split()[0])
        total_kb = meminfo.get("MemTotal", 0)
        avail_kb = meminfo.get("MemAvailable", meminfo.get("MemFree", 0))
        if total_kb > 0:
            used_kb = total_kb - avail_kb
            ram_used_gb = round(used_kb / (1024 * 1024), 1)
            ram_pct = round(100.0 * used_kb / total_kb)
    except Exception:
        unavailable.extend(["ram_used_gb", "ram_pct"])

    unavailable.append("gpu")
    return cpu_load, ram_used_gb, ram_pct, gpu, unavailable


class _FILETIME(ctypes.Structure):
    _fields_ = [("dwLowDateTime", ctypes.c_uint32), ("dwHighDateTime", ctypes.c_uint32)]


class _MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_uint32),
        ("dwMemoryLoad", ctypes.c_uint32),
        ("ullTotalPhys", ctypes.c_uint64),
        ("ullAvailPhys", ctypes.c_uint64),
        ("ullTotalPageFile", ctypes.c_uint64),
        ("ullAvailPageFile", ctypes.c_uint64),
        ("ullTotalVirtual", ctypes.c_uint64),
        ("ullAvailVirtual", ctypes.c_uint64),
        ("ullAvailExtendedVirtual", ctypes.c_uint64),
    ]


def _ft_int(ft) -> int:
    return (ft.dwHighDateTime << 32) | ft.dwLowDateTime


def read_windows_telemetry():
    """Native Win32 calls via ctypes; no subprocess (spawning PowerShell per poll inflated the CPU reading)."""
    unavailable = []
    cpu_load = None
    ram_used_gb = None
    ram_pct = None
    gpu = None

    try:
        k32 = ctypes.windll.kernel32

        def sample():
            idle, kern, user = _FILETIME(), _FILETIME(), _FILETIME()
            if not k32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kern), ctypes.byref(user)):
                raise OSError("GetSystemTimes failed")
            return _ft_int(idle), _ft_int(kern), _ft_int(user)

        i1, k1, u1 = sample()
        time.sleep(0.25)
        i2, k2, u2 = sample()
        total = (k2 - k1) + (u2 - u1)  # kernel time includes idle time
        if total > 0:
            cpu_load = max(0, min(100, round(100.0 * (total - (i2 - i1)) / total)))
        else:
            unavailable.append("cpu_load")
    except Exception:
        unavailable.append("cpu_load")

    try:
        ms = _MEMORYSTATUSEX()
        ms.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms)):
            raise OSError("GlobalMemoryStatusEx failed")
        used = ms.ullTotalPhys - ms.ullAvailPhys
        ram_used_gb = round(used / (1024 ** 3), 1)
        ram_pct = int(ms.dwMemoryLoad)
    except Exception:
        unavailable.extend(["ram_used_gb", "ram_pct"])

    unavailable.append("gpu")
    return cpu_load, ram_used_gb, ram_pct, gpu, unavailable


def get_status_payload():
    sys_name = platform.system()
    if sys_name == "Linux":
        cpu_load, ram_used_gb, ram_pct, gpu, unavailable = read_linux_telemetry()
    elif sys_name == "Windows":
        cpu_load, ram_used_gb, ram_pct, gpu, unavailable = read_windows_telemetry()
    else:
        cpu_load = ram_used_gb = ram_pct = gpu = None
        unavailable = ["cpu_load", "ram_used_gb", "ram_pct", "gpu"]

    return {
        "ok": True,
        "helper": "online",
        "platform": sys_name,
        "timestamp_ct": now_ct_iso(),
        "cpu_load": cpu_load,
        "ram_used_gb": ram_used_gb,
        "ram_pct": ram_pct,
        "gpu": gpu,
        "game_mode": STATE["game_mode"],
        "web_paused": STATE["web_paused"],
        "backup": STATE["backup"],
        "unavailable": unavailable,
    }


def perform_action(action: str):
    sys_name = platform.system()

    if action == "lock":
        if sys_name == "Windows":
            try:
                subprocess.Popen(["rundll32.exe", "user32.dll,LockWorkStation"], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                return {"ok": True, "action": "lock", "message": "Windows workstation lock triggered."}
            except Exception as exc:
                return {"ok": False, "action": "lock", "message": f"Lock failed: {exc}"}
        return {
            "ok": False,
            "action": "lock",
            "message": f"Lock PC requires Windows (rundll32 user32.dll,LockWorkStation); current OS is {sys_name}.",
        }

    if action == "backup":
        src = CONFIG["backup_src"]
        dst = CONFIG["backup_dst"]
        if not src or not dst:
            return {
                "ok": False,
                "action": "backup",
                "message": "Backup not configured. Set HUB_BACKUP_SRC and HUB_BACKUP_DST (or pass --backup-src / --backup-dst).",
            }
        if not os.path.exists(src):
            return {"ok": False, "action": "backup", "message": f"Backup source not found: {src}"}
        stamp = datetime.datetime.now(CT_TZ).strftime("%Y%m%d-%H%M%S")
        target = os.path.join(dst, f"hub-backup-{stamp}")
        try:
            shutil.copytree(src, target)
            STATE["backup"] = {"finished_ct": now_ct_iso(), "target": target}
            return {"ok": True, "action": "backup", "message": f"Backup completed to {target}"}
        except Exception as exc:
            return {"ok": False, "action": "backup", "message": f"Backup failed: {exc}"}

    if action == "pause_web":
        STATE["web_paused"] = True
        return {"ok": True, "action": "pause_web", "message": "Web gate flagged as paused in local helper."}

    if action == "resume_web":
        STATE["web_paused"] = False
        return {"ok": True, "action": "resume_web", "message": "Web gate resumed in local helper."}

    if action == "game_on":
        STATE["game_mode"] = True
        return {"ok": True, "action": "game_on", "message": "Game Mode ON in local helper."}

    if action == "game_off":
        STATE["game_mode"] = False
        return {"ok": True, "action": "game_off", "message": "Game Mode OFF in local helper."}

    return {"ok": False, "action": action, "message": f"Unknown action: {action}"}


ELON_CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "elon-config.json")
ELON_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
ELON_MAX_LEN = 2000


def load_elon_config():
    try:
        with open(ELON_CONFIG_PATH, "r", encoding="utf-8") as f:
            cfg = json.load(f)
    except FileNotFoundError:
        return None, "elon-config.json not found next to hub_helper.py"
    except Exception as exc:
        return None, f"elon-config.json unreadable ({type(exc).__name__})"
    url = str(cfg.get("relay_url", "")).strip().rstrip("/")
    tok = str(cfg.get("hub_token", "")).strip()
    if not url.startswith("https://") and not url.startswith("http://"):
        return None, "elon-config.json has no valid relay_url"
    if not tok:
        return None, "elon-config.json has no hub_token"
    return {"relay_url": url, "hub_token": tok}, None


def elon_relay(method: str, path: str, body=None):
    """Returns (http_code, payload). Never raises."""
    cfg, err = load_elon_config()
    if not cfg:
        return 503, {"ok": False, "state": "misconfigured", "error": err}
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        cfg["relay_url"] + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json", "X-Hub-Token": cfg["hub_token"], "User-Agent": "NicholasCommandHub/2"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            code, raw = r.status, r.read(200000)
    except urllib.error.HTTPError as exc:
        code, raw = exc.code, exc.read(200000)
    except Exception as exc:
        return 502, {"ok": False, "state": "relay_unreachable", "error": f"Elon relay unreachable ({type(exc).__name__})"}
    try:
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError
    except Exception:
        # e.g. Cloudflare HTML error page when the quick tunnel is gone
        return 502, {"ok": False, "state": "relay_unreachable", "error": f"Elon relay returned HTTP {code} (not the relay; tunnel URL may be stale)"}
    if code == 401:
        payload.setdefault("state", "misconfigured")
        payload["error"] = "Relay rejected the hub token in elon-config.json"
    elif code >= 400:
        payload.setdefault("state", "relay_error")
    return code, payload


class HelperHandler(BaseHTTPRequestHandler):
    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send_json(200, {"ok": True})

    def do_GET(self):
        route = self.path.split("?")[0]
        if route == "/status":
            self._send_json(200, get_status_payload())
        elif route == "/elon/reply":
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            rid = (qs.get("id") or [""])[0]
            if not ELON_ID_RE.match(rid):
                self._send_json(400, {"ok": False, "state": "bad_request", "error": "Invalid reply id"})
                return
            code, payload = elon_relay("GET", "/reply/" + rid)
            self._send_json(code, payload)
        else:
            self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        if self.path.split("?")[0] == "/elon/ask":
            self._handle_elon_ask()
            return
        if self.path.split("?")[0] != "/action":
            self._send_json(404, {"ok": False, "error": "Not found"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body"})
            return
        action = str(data.get("action", "")).strip()
        res = perform_action(action)
        self._send_json(200 if res.get("ok") else 400, res)

    def _handle_elon_ask(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 20000:
                self._send_json(413, {"ok": False, "state": "bad_request", "error": "Message too large"})
                return
            data = json.loads((self.rfile.read(length) if length > 0 else b"{}").decode("utf-8"))
            msg = str(data.get("message", "")).strip()
        except Exception:
            self._send_json(400, {"ok": False, "state": "bad_request", "error": "Invalid JSON body"})
            return
        if not msg:
            self._send_json(400, {"ok": False, "state": "bad_request", "error": "Empty message"})
            return
        if len(msg) > ELON_MAX_LEN:
            self._send_json(413, {"ok": False, "state": "bad_request", "error": f"Message over {ELON_MAX_LEN} characters"})
            return
        code, payload = elon_relay("POST", "/ask", {"message": msg})
        self._send_json(code, payload)

    def log_message(self, fmt, *args):
        # Quiet console unless debugging
        pass


def main():
    parser = argparse.ArgumentParser(description="Nicholas Command Hub Local Helper")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("HUB_HELPER_PORT", "8765")))
    parser.add_argument("--backup-src", default=CONFIG["backup_src"])
    parser.add_argument("--backup-dst", default=CONFIG["backup_dst"])
    args = parser.parse_args()

    CONFIG["backup_src"] = args.backup_src
    CONFIG["backup_dst"] = args.backup_dst

    server = ThreadingHTTPServer((args.host, args.port), HelperHandler)
    print(f"Nicholas Command Hub Helper listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nHelper stopped.")
        server.server_close()


if __name__ == "__main__":
    main()
