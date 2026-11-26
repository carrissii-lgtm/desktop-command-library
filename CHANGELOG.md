# Changelog — NICHOLAS // COMMAND HUB (v2)

## 2026-11-24 — Adapted JARVIS Hub v1.2.1 into Nicholas Command Hub (v2)

### What Changed
1. **Adapted JARVIS v1.2.1 base (`index.html`, `styles.css`, `js/app.js`) without modifying the original**
   - Preserved the dark navy (`#02050b` / `#060d1a`), cyan glow (`#00f0ff`), amber warning (`#ffb800`), layered `.hub` back-plate, and raised `.panel` HUD aesthetic.
   - Collapsed the multi-AI switcher (Vision / Jarvis / Friday / Edith / Web) into **one Resident AI** on the central command stage.
   - Replaced the top-bar AI switcher with a **context switcher** (`COMMAND`, `FEEDS & SLOTS`, `CLAIMS GATE`, `SITES & OPS`).
2. **Left desk cards open dedicated windows (`desks/*.html`)**
   - Removed the culinary center-stage override; clicking **Claims desk** (`Alt+1`), **Study desk** (`Alt+2`), **Pantry desk** (`Alt+3`), **Finance desk** (`Alt+4`), or **Resume desk** (`Alt+5`) opens its own standalone HUD page in a separate window (`desks/claims.html`, `desks/study.html`, `desks/kitchen.html`, `desks/finance.html`, `desks/resume.html`).
3. **Minimal local helper (`helper/hub_helper.py`) & honest VERONICA/telemetry**
   - Implemented `GET /status` and `POST /action` (`lock`, `backup`, `pause_web`, `resume_web`, `game_on`, `game_off`) on `http://127.0.0.1:8765`.
   - `lock` triggers `rundll32.exe user32.dll,LockWorkStation` on Windows and reports an honest error on non-Windows.
   - Hub displays `HELPER OFFLINE` and `offline`/`unavailable` telemetry whenever the helper is not reachable; never fakes success.
4. **Ported v1.0 live-feed slot/registry (`js/registry.js`)**
   - Ported named slots, `json-http` / `rss-or-atom` / `html-excerpt` (`iframe-embed`) / `manual-or-agent` / `empty` source types, `empty`/`loading`/`live`/`stale`/`error` states, Central Time (`America/Chicago`) timestamps, and Bind/Agent Push modals.
5. **Added regex PII sanitizer (`js/sanitizer.js`, `tests/sanitizer.test.mjs`) & VA Gate (`js/va-gate.js`)**
   - Automatically redacts SSNs, VA file numbers, DoD EDIPIs, phone numbers, email addresses, DOBs, and account numbers from command-stage input and Browser File API attachments before reaching the Resident AI.
   - Gated the VA / Claims section (`CLAIMS GATE` context + `desks/claims.html`) behind an explicit local SHA-256 passphrase lock (locked by default, no silent unlock, localStorage + Browser File API only).

### Why
- Nicholas confirmed JARVIS Hub v1.2.1 is the exact command-center look and layout he wants, while needing a single Resident AI, separate-window desks, real local-helper actions, live-feed slots, a strict PII sanitizer, and a passphrase-gated VA/Claims workspace.
