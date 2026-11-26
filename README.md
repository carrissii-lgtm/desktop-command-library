# NICHOLAS // COMMAND HUB (v2)

Personal command-center hub adapted from **JARVIS Hub v1.2.1** (dark navy, cyan glow, amber warnings, layered back-plate and raised panels).  
Original JARVIS files (`C:\Users\caris\JARVIS\Releases\jarvis-v1.2.1\hub\index.html` and `/workspace/jarvis-ref/jarvis-v1.2.1-hub.html`) are **never** modified.

---

## 1. How to Open the Hub

1. Serve the folder locally (recommended so `window.open` and `localStorage` behave cleanly across desk windows):
   ```bash
   cd nicholas-command-hub
   python3 -m http.server 8080
   ```
   Then open `http://127.0.0.1:8080` in Chrome or Edge.
   *(You can also open `index.html` directly via `file://` in a browser.)*

---

## 2. How to Start the Local Helper (VERONICA & Telemetry)

The browser cannot lock a PC, read OS CPU/RAM, or copy local backup folders by itself. Start the minimal zero-dependency Python 3 helper on `http://127.0.0.1:8765`:

```bash
cd nicholas-command-hub
python3 helper/hub_helper.py
```

Optional backup paths (for **BACKUP NOW**):
```bash
HUB_BACKUP_SRC="C:\Users\caris\Documents\Important" HUB_BACKUP_DST="G:\Backups" python3 helper/hub_helper.py
```

### Helper HTTP Contract
- `GET /status` — Returns `{ ok, helper, platform, timestamp_ct, cpu_load, ram_used_gb, ram_pct, gpu, game_mode, web_paused, backup, unavailable }`. Unreadable metrics are honestly listed in `unavailable`.
- `POST /action` — Body: `{ "action": "lock" | "backup" | "pause_web" | "resume_web" | "game_on" | "game_off" }`.
  - `lock`: runs `rundll32.exe user32.dll,LockWorkStation` on Windows; returns an honest error on non-Windows.
  - If the helper is not running, the hub shows **HELPER OFFLINE** and never fakes success.

---

## 3. How to Bind a Live-Feed Slot

1. Click **FEEDS & SLOTS** in the top bar (or scroll to **SIDE // LIVE SLOTS** on the right).
2. Click **BIND** (on an empty slot) or **CONFIG** (on an existing slot).
3. Choose the `Source Type`:
   - `json-http`: Polls a public, no-auth JSON endpoint.
   - `rss-or-atom`: Parses public RSS `<item>` or Atom `<entry>` XML feeds.
   - `html-excerpt`: Fetches HTML excerpt or renders a sandboxed `<iframe>` (`renderer: iframe-embed`).
   - `manual-or-agent`: Accepts pushed updates via **AGENT PUSH** in the top bar.
   - `empty`: Unbinds the slot.
4. Click **SAVE & POLL**. Every slot displays `EMPTY`, `LOADING`, `LIVE`, `STALE`, or `ERROR` with a Central Time (`America/Chicago`) timestamp.

### Wired Example Feeds
- `home-va-feed`: Federal Register VA documents (`json-http`, live).
- `side-github-status`: GitHub Status API (`json-http`, live).
- `sites-repo-feed`: GitHub API probe for `carrissii-lgtm/veteran-education-planner`.
- `home-brief`: Ready for manual/agent pushes (`manual-or-agent`).
- Open slots kept ready: `home-open-slot`, `side-open-slot`, `gibill-open-slot`.

---

## 4. How to Unlock the VA / Claims Desk

1. Click **CLAIMS GATE** in the top bar, **or** click **Claims desk** (`Alt+1`) in the left column to open `desks/claims.html` in a separate window.
2. The VA/Claims section is **locked by default** on every browser session (no silent unlock).
3. On first visit, enter a local passphrase (min 4 characters) and click **SET & UNLOCK**. Its SHA-256 hash is stored in `localStorage`.
4. On subsequent visits, enter your passphrase and click **UNLOCK**. Click **LOCK NOW** anytime to re-lock.
5. All VA notes and local file reads (via the **Browser File API**) stay local to your browser.

---

## 5. How the PII Sanitizer Works & How to Run Tests

`js/sanitizer.js` strips structured PII **before** any text reaches the Resident AI:
- SSNs (`123-45-6789`, `123 45 6789`, labeled 9-digit SSNs)
- VA File / C-File numbers (`VA File #12345678`, `C-123456789`)
- DoD EDIPI / 10-digit IDs
- Phone numbers, Email addresses, DOB-style dates, and 13–19 digit account numbers

> **Note:** Regex handles structured PII only. Fuzzy personal info (nicknames, informal references, context-dependent hints) is for model-level handling, not regex.

Run the Node test suite:
```bash
cd nicholas-command-hub
node tests/sanitizer.test.mjs
```
