#!/usr/bin/env python3
"""
Minimal local helper for Nicholas Command Hub.
Contract:
  - GET  /status  -> helper health, honest system telemetry (or unavailable fields)
  - POST /action  -> { "action": "lock" | "backup" | "pause_web" | "resume_web" | "game_on" | "game_off" }
                     returns { ok, action, message }

Zero external dependencies (Python 3 stdlib only).
Default URL: http://127.0.0.1:8765
"""

import argparse
import datetime
import json
import os
import platform
import shutil
import subprocess
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo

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


def read_windows_telemetry():
    unavailable = []
    cpu_load = None
    ram_used_gb = None
    ram_pct = None
    gpu = None

    try:
        out = subprocess.check_output(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                "$os=Get-CimInstance Win32_OperatingSystem; "
                "$cpu=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average; "
                "Write-Output \"$cpu|$($os.TotalVisibleMemorySize)|$($os.FreePhysicalMemory)\"",
            ],
            text=True,
            timeout=3,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).strip()
        parts = out.split("|")
        if len(parts) == 3:
            if parts[0]:
                cpu_load = round(float(parts[0]))
            total_kb = float(parts[1])
            free_kb = float(parts[2])
            used_kb = total_kb - free_kb
            ram_used_gb = round(used_kb / (1024 * 1024), 1)
            ram_pct = round(100.0 * used_kb / total_kb)
    except Exception:
        unavailable.extend(["cpu_load", "ram_used_gb", "ram_pct"])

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
        if self.path.split("?")[0] == "/status":
            self._send_json(200, get_status_payload())
        else:
            self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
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
