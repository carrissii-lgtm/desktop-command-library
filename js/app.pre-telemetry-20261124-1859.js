/* ==========================================================================
   NICHOLAS COMMAND HUB — Main Controller (js/app.js)
   Adapted from JARVIS Hub v1.2.1:
   - Single Resident AI on center stage (no multi-AI switcher, no desk iframes)
   - Top bar switches contexts (COMMAND | FEEDS & SLOTS | CLAIMS GATE | SITES & OPS)
   - Left desk cards open dedicated windows (desks/*.html)
   - Right side: Inbox, Telemetry, VERONICA (via local helper), Side Live Slots
   - Sanitizer runs on all command-stage & File API text before reaching AI
   - VA Gate locked by default (explicit passphrase unlock)
   ========================================================================== */

(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const CT_TZ = 'America/Chicago';

  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem('nch:' + k);
        return v === null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem('nch:' + k, JSON.stringify(v));
      } catch {}
    }
  };

  let HELPER_URL = store.get('helperUrl', 'http://127.0.0.1:8765');
  let AI_ENDPOINT = store.get('aiEndpoint', ''); // Optional local Ollama/chat endpoint; blank = local command mode
  let helperOnline = false;
  let helperState = { game_mode: false, web_paused: false };
  let activeContext = 'command';
  let pendingAttachment = null; // { name, sanitizedText, redactedCount, categories }
  const activityLog = [];

  function nowCT(withSeconds = false) {
    return new Date().toLocaleTimeString('en-US', {
      timeZone: CT_TZ,
      hour: '2-digit',
      minute: '2-digit',
      ...(withSeconds ? { second: '2-digit' } : {}),
      hour12: false
    });
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3600);
  }

  function logActivity(kind, label, detail) {
    activityLog.unshift({
      time: nowCT(false),
      kind,
      label,
      detail
    });
    if (activityLog.length > 60) activityLog.pop();
    renderActivity();
  }

  function renderActivity() {
    const ul = $('#events');
    if (!ul) return;
    ul.textContent = '';
    if (!activityLog.length) {
      const li = document.createElement('li');
      li.innerHTML = '<span>--:--</span><span>INFO</span><span>Waiting for events…</span>';
      ul.append(li);
      return;
    }
    const clsMap = { ok: 'k-ok', sec: 'k-sec', err: 'k-err', info: 'k-info' };
    for (const ev of activityLog.slice(0, 30)) {
      const li = document.createElement('li');
      const s1 = document.createElement('span');
      s1.textContent = ev.time;
      const s2 = document.createElement('span');
      s2.className = clsMap[ev.kind] || 'k-info';
      s2.textContent = ev.label;
      const s3 = document.createElement('span');
      s3.textContent = ev.detail;
      li.append(s1, s2, s3);
      ul.append(li);
    }
  }

  /* ---------- Central Time Clock ---------- */
  function tickClock() {
    const d = new Date();
    $('#clockT').textContent =
      d.toLocaleTimeString('en-US', { timeZone: CT_TZ, hour: '2-digit', minute: '2-digit', hour12: false }) + ' CT';
    $('#clockD').textContent = d.toLocaleDateString('en-US', {
      timeZone: CT_TZ,
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    });
    $('#todayDate').textContent = d.toLocaleDateString('en-US', {
      timeZone: CT_TZ,
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    });
  }
  tickClock();
  setInterval(tickClock, 10000);

  /* ---------- Top Bar Context Switcher (replaces multi-AI switcher) ---------- */
  function setContext(ctx) {
    activeContext = ctx;
    $$('.ctx-btn[data-ctx]').forEach((b) => b.classList.toggle('active', b.dataset.ctx === ctx));
    $('#ctxCommand').hidden = ctx !== 'command';
    $('#ctxFeeds').hidden = ctx !== 'feeds';
    $('#ctxClaims').hidden = ctx !== 'claims';
    $('#ctxSites').hidden = ctx !== 'sites';
    $('#dsDesk').textContent =
      { command: 'Command Home', feeds: 'Live Feeds', claims: 'Claims Gate', sites: 'Sites & Ops' }[ctx] || ctx;
    if (ctx === 'claims') renderClaimsGatePanel();
    if (ctx === 'feeds') renderFeedSlots();
    if (ctx === 'sites') renderSitesPanel();
  }

  $$('.ctx-btn[data-ctx]').forEach((b) => {
    b.addEventListener('click', () => setContext(b.dataset.ctx));
  });

  /* ---------- Left Desk Cards: Open Dedicated Pages in Separate Window ---------- */
  const DESKS = [
    { app: 'va', key: '1', tags: ['claims', 'va'], url: 'desks/claims.html', name: 'Claims Desk (Gated)' },
    { app: 'school', key: '2', tags: ['school', 'study', 'class'], url: 'desks/study.html', name: 'Study Desk' },
    { app: 'culinary', key: '3', tags: ['pantry', 'food', 'culinary', 'recipe'], url: 'desks/kitchen.html', name: 'Pantry / Kitchen Desk' },
    { app: 'finance', key: '4', tags: ['finance', 'money', 'budget'], url: 'desks/finance.html', name: 'Finance Desk' },
    { app: 'resume', key: '5', tags: ['resume', 'career', 'job'], url: 'desks/resume.html', name: 'Resume Desk' }
  ];

  function openDeskWindow(id) {
    const desk = DESKS.find((d) => d.app === id);
    if (!desk) return false;
    const win = window.open(desk.url, '_blank', 'noopener');
    const opened = store.get('deskOpened', {});
    opened[id] = Date.now();
    store.set('deskOpened', opened);
    renderDeskCards();
    if (win) {
      toast('Opened ' + desk.name + ' in separate window');
      logActivity('info', 'DESK', 'Opened ' + desk.name + ' (separate window)');
    } else {
      toast('Popup blocked — allow popups or open ' + desk.url);
    }
    return true;
  }

  $$('.module[data-app]').forEach((card) => {
    card.addEventListener('click', () => openDeskWindow(card.dataset.app));
  });

  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const d = DESKS.find((x) => x.key === e.key);
    if (!d) return;
    e.preventDefault();
    openDeskWindow(d.app);
  });

  function deskForTag(tag) {
    const t = tag.replace('#', '').toLowerCase();
    return DESKS.find((d) => d.tags.includes(t));
  }

  function renderDeskCards() {
    const opened = store.get('deskOpened', {});
    const todos = store.get('todo', []);
    for (const d of DESKS) {
      const card = document.querySelector(`.module[data-app="${d.app}"]`);
      if (!card) continue;
      const nx = card.querySelector('.desknext');
      if (nx) {
        const open = todos.filter(
          (it) => !it.d && (it.t.match(/#[a-z]+/gi) || []).some((tg) => deskForTag(tg) === d)
        );
        if (open.length) {
          nx.textContent = 'Next: ' + open[0].t.replace(/\s*#[a-z]+/gi, '').trim();
          nx.classList.add('has');
        } else if (opened[d.app]) {
          const mins = Math.round((Date.now() - opened[d.app]) / 60000);
          nx.textContent = 'Opened ' + (mins < 1 ? 'just now' : mins + 'm ago');
          nx.classList.remove('has');
        } else {
          nx.textContent = 'Click to open in new window';
          nx.classList.remove('has');
        }
      }
    }
    updateVaDeskPill();
  }

  function updateVaDeskPill() {
    const pill = $('#st-va');
    const sub = $('#sub-va');
    if (!pill || !window.HUB_VA_GATE) return;
    const unlocked = window.HUB_VA_GATE.isUnlocked();
    pill.className = 'pill ' + (unlocked ? 'ok' : 'attn');
    pill.textContent = unlocked ? 'UNLOCKED' : 'LOCKED';
    if (sub) {
      sub.textContent = unlocked ? 'Session unlocked · local only' : 'Passphrase required';
    }
  }

  /* ---------- Resident AI Command Stage + Mandatory PII Sanitizer ---------- */
  function addMsg(who, text, extraClass = '') {
    const d = document.createElement('div');
    d.className = 'msg ' + who + (extraClass ? ' ' + extraClass : '');
    const w = document.createElement('span');
    w.className = 'who';
    w.textContent = who === 'you' ? 'YOU' : who === 'ai' ? 'RESIDENT AI' : 'SYSTEM';
    const t = document.createElement('span');
    t.className = 'txt';
    t.textContent = text;
    d.append(w, t);
    const convo = $('#convo');
    convo.append(d);
    convo.scrollTop = convo.scrollHeight;
    return t;
  }

  function updateSanitizerStatus(result) {
    const el = $('#sanitizerStatus');
    if (!el) return;
    if (result && result.modified) {
      el.innerHTML = `<span style="color:var(--amber)">SANITIZER ACTIVE:</span> Redacted ${result.redactedCount} PII item(s) [${result.categories.join(', ')}] before AI dispatch.`;
      logActivity('sec', 'SANITIZER', `Stripped ${result.redactedCount} PII item(s): ${result.categories.join(', ')}`);
    } else {
      el.innerHTML = `<span style="color:var(--good)">SANITIZER ARMED:</span> Strips SSN, VA File #, DoD EDIPI, Phone, Email, DOB before AI. (Fuzzy PII = model-level)`;
    }
  }

  // Browser File API attachment -> sanitized immediately before AI can see it
  $('#attachFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const res = window.HUB_SANITIZER.sanitizeText(raw);
      pendingAttachment = {
        name: file.name,
        sanitizedText: res.sanitized.slice(0, 6000),
        redactedCount: res.redactedCount,
        categories: res.categories
      };
      updateSanitizerStatus(res);
      $('#attachBadge').textContent = `Attached: ${file.name} (${res.redactedCount} PII stripped)`;
      $('#attachBadge').hidden = false;
      $('#clearAttachBtn').hidden = false;
      toast(`File "${file.name}" loaded & sanitized (${res.redactedCount} PII stripped).`);
    } catch (err) {
      toast('Could not read file: ' + err.message);
    }
    e.target.value = '';
  });

  $('#clearAttachBtn').addEventListener('click', () => {
    pendingAttachment = null;
    $('#attachBadge').hidden = true;
    $('#clearAttachBtn').hidden = true;
  });

  async function handleCommand(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed && !pendingAttachment) return;

    // 1. ALWAYS sanitize user text before it reaches any AI logic
    const san = window.HUB_SANITIZER.sanitizeText(trimmed);
    updateSanitizerStatus(san);

    let outbound = san.sanitized;
    if (pendingAttachment) {
      outbound += `\n\n[Attached File: ${pendingAttachment.name} (sanitized)]\n${pendingAttachment.sanitizedText}`;
      pendingAttachment = null;
      $('#attachBadge').hidden = true;
      $('#clearAttachBtn').hidden = true;
    }

    addMsg('you', outbound);

    // 2. Check deterministic local hub commands first
    const low = san.sanitized.toLowerCase();
    const openMatch = low.match(/^(?:open|launch)\s+(claims|va|study|school|kitchen|culinary|pantry|finance|resume)\b/);
    if (openMatch) {
      const map = { va: 'va', claims: 'va', study: 'school', school: 'school', kitchen: 'culinary', culinary: 'culinary', pantry: 'culinary', finance: 'finance', resume: 'resume' };
      openDeskWindow(map[openMatch[1]]);
      addMsg('ai', `Opening ${openMatch[1]} desk in a separate window.`);
      return;
    }

    if (/\b(game mode on|enable game mode)\b/.test(low)) {
      await triggerHelperAction('game_on', true);
      return;
    }
    if (/\b(game mode off|disable game mode)\b/.test(low)) {
      await triggerHelperAction('game_off', true);
      return;
    }
    if (/\bpause web\b/.test(low)) {
      await triggerHelperAction('pause_web', true);
      return;
    }
    if (/\bresume web\b/.test(low)) {
      await triggerHelperAction('resume_web', true);
      return;
    }
    if (/\bbackup now\b/.test(low)) {
      await triggerHelperAction('backup', true);
      return;
    }
    if (/\block pc\b/.test(low)) {
      await triggerHelperAction('lock', true);
      return;
    }

    // 3. Optional local AI endpoint (never fakes an AI response if not configured)
    if (AI_ENDPOINT) {
      const outEl = addMsg('ai', 'Thinking…');
      try {
        const res = await fetch(AI_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: outbound, stream: false })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        outEl.textContent = data.response || data.reply || JSON.stringify(data);
      } catch (err) {
        outEl.textContent = `Local AI endpoint unreachable (${err.message}). Sanitized prompt was NOT sent externally.`;
      }
      return;
    }

    addMsg(
      'ai',
      `Sanitized input received (${san.redactedCount} PII item(s) stripped). No local LLM endpoint is configured yet — use "open <desk>", VERONICA commands, or configure a local AI endpoint in Helper Config.`
    );
  }

  $('#cmdForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#cmdInput');
    const v = inp.value;
    inp.value = '';
    handleCommand(v);
  });

  /* ---------- Local Helper Telemetry & VERONICA Defense Actions ---------- */
  const ARMED = {};
  function twoStep(btn, label, run) {
    if (ARMED[btn.id]) {
      clearTimeout(ARMED[btn.id]);
      delete ARMED[btn.id];
      btn.classList.remove('armed');
      run();
      return;
    }
    btn.classList.add('armed');
    btn.textContent = 'CONFIRM: ' + label;
    ARMED[btn.id] = setTimeout(() => {
      delete ARMED[btn.id];
      btn.classList.remove('armed');
      syncVeronicaButtons();
    }, 5000);
  }

  function syncVeronicaButtons() {
    if (!ARMED.btnGame) {
      $('#btnGame').textContent = helperState.game_mode ? 'GAME MODE ON' : 'GAME MODE';
      $('#btnGame').classList.toggle('on', Boolean(helperState.game_mode));
    }
    if (!ARMED.btnWeb) {
      $('#btnWeb').textContent = helperState.web_paused ? 'WEB PAUSED' : 'PAUSE WEB';
      $('#btnWeb').classList.toggle('on', Boolean(helperState.web_paused));
    }
    if (!ARMED.btnBackup) $('#btnBackup').textContent = 'BACKUP NOW';
    if (!ARMED.btnLock) $('#btnLock').textContent = 'LOCK PC';
  }

  async function triggerHelperAction(action, fromChat = false) {
    try {
      const res = await fetch(HELPER_URL + '/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const msg = data.message || `Action "${action}" failed`;
        toast(msg);
        logActivity('err', 'HELPER', msg);
        if (fromChat) addMsg('ai', 'Helper reported error: ' + msg);
      } else {
        toast(data.message);
        logActivity('ok', 'VERONICA', data.message);
        if (fromChat) addMsg('ai', data.message);
        pollHelper();
      }
    } catch {
      const msg = `Helper offline (${HELPER_URL}) — cannot run "${action}".`;
      toast(msg);
      logActivity('err', 'OFFLINE', msg);
      if (fromChat) addMsg('ai', msg);
    }
    syncVeronicaButtons();
  }

  $('#btnGame').addEventListener('click', (e) => {
    const act = helperState.game_mode ? 'game_off' : 'game_on';
    twoStep(e.currentTarget, act === 'game_on' ? 'GAME MODE ON' : 'GAME MODE OFF', () => triggerHelperAction(act));
  });
  $('#btnWeb').addEventListener('click', (e) => {
    const act = helperState.web_paused ? 'resume_web' : 'pause_web';
    twoStep(e.currentTarget, act === 'pause_web' ? 'PAUSE WEB' : 'RESUME WEB', () => triggerHelperAction(act));
  });
  $('#btnBackup').addEventListener('click', (e) => {
    twoStep(e.currentTarget, 'BACKUP NOW', () => triggerHelperAction('backup'));
  });
  $('#btnLock').addEventListener('click', (e) => {
    twoStep(e.currentTarget, 'LOCK PC', () => triggerHelperAction('lock'));
  });

  const setBar = (id, pct) => {
    const el = $(id);
    if (!el) return;
    if (pct === null || pct === undefined) {
      el.style.width = '0%';
      return;
    }
    el.style.width = Math.max(0, Math.min(100, pct)) + '%';
  };

  async function pollHelper() {
    const pill = $('#helperPill');
    const sysLine = $('#sysLine');
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch(HELPER_URL + '/status', { cache: 'no-store', signal: ctrl.signal });
      clearTimeout(tid);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const s = await res.json();
      helperOnline = true;
      helperState.game_mode = Boolean(s.game_mode);
      helperState.web_paused = Boolean(s.web_paused);

      if (pill) {
        pill.className = 'state ok';
        pill.textContent = `HELPER ONLINE (${s.platform || 'local'})`;
      }

      $('#v-cpu').textContent = s.cpu_load != null ? s.cpu_load + '%' : 'unavailable';
      setBar('#b-cpu', s.cpu_load);

      $('#v-ram').textContent = s.ram_used_gb != null ? `${s.ram_used_gb} GB (${s.ram_pct}%)` : 'unavailable';
      setBar('#b-ram', s.ram_pct);

      if (s.gpu) {
        $('#v-gt').textContent = s.gpu.temp + '°C';
        setBar('#b-gt', s.gpu.temp);
        const gp = Math.round((100 * s.gpu.mem_used) / s.gpu.mem_total);
        $('#v-gm').textContent = `${(s.gpu.mem_used / 1024).toFixed(1)} GB`;
        setBar('#b-gm', gp);
      } else {
        $('#v-gt').textContent = 'unavailable';
        setBar('#b-gt', null);
        $('#v-gm').textContent = 'unavailable';
        setBar('#b-gm', null);
      }

      $('#aiStat').textContent = `Helper: ${HELPER_URL} · ${s.timestamp_ct || ''}`;
      $('#defStat').textContent = `Game mode: ${s.game_mode ? 'ON' : 'off'} · Web gate: ${s.web_paused ? 'PAUSED' : 'active'}${
        s.backup ? ` · Last backup: ${s.backup.finished_ct}` : ''
      }`;
      if (sysLine) sysLine.textContent = `Helper online · ${nowCT(false)} CT`;
      syncVeronicaButtons();
    } catch {
      helperOnline = false;
      if (pill) {
        pill.className = 'state bad';
        pill.textContent = 'HELPER OFFLINE';
      }
      $('#v-cpu').textContent = 'offline';
      $('#v-gt').textContent = 'offline';
      $('#v-gm').textContent = 'offline';
      $('#v-ram').textContent = 'offline';
      setBar('#b-cpu', null);
      setBar('#b-gt', null);
      setBar('#b-gm', null);
      setBar('#b-ram', null);
      $('#aiStat').textContent = `Helper offline (${HELPER_URL}) — run python3 helper/hub_helper.py`;
      $('#defStat').textContent = 'VERONICA actions require local helper running.';
      if (sysLine) sysLine.textContent = `Helper offline · ${nowCT(false)} CT`;
    }
  }

  /* ---------- Quick Notes & To-Do (localStorage) ---------- */
  function renderList(name) {
    const items = store.get(name, name === 'todo' ? [{ t: 'Start local helper (python3 helper/hub_helper.py)', d: false }] : []);
    const ul = $('#' + name);
    if (!ul) return;
    ul.innerHTML = '';
    items.forEach((it, i) => {
      const li = document.createElement('li');
      if (name === 'todo') {
        const c = document.createElement('button');
        c.className = 'check' + (it.d ? ' done' : '');
        c.setAttribute('aria-label', 'Done');
        c.addEventListener('click', () => {
          items[i].d = !items[i].d;
          store.set(name, items);
          renderList(name);
        });
        li.append(c);
      }
      const s = document.createElement('span');
      if (it.d) s.className = 'done-text';
      it.t.split(/(#[a-z]+)/i).forEach((part) => {
        if (/^#[a-z]+$/i.test(part) && deskForTag(part)) {
          const c = document.createElement('span');
          c.className = 'desktag';
          c.textContent = part;
          s.append(c);
        } else if (part) {
          s.append(part);
        }
      });
      const x = document.createElement('button');
      x.className = 'x';
      x.textContent = '×';
      x.setAttribute('aria-label', 'Remove');
      x.addEventListener('click', () => {
        items.splice(i, 1);
        store.set(name, items);
        renderList(name);
      });
      li.append(s, x);
      ul.append(li);
    });
    if (name === 'todo') {
      const open = items.filter((x) => !x.d).length;
      const tc = $('#todoCount');
      if (tc) tc.innerHTML = `<b>To-do</b> ${open} open`;
    }
    renderDeskCards();
  }

  $$('.addrow').forEach((f) => {
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = f.dataset.list;
      const inp = f.querySelector('input');
      if (!inp.value.trim()) return;
      const items = store.get(name, []);
      items.push({ t: inp.value.trim(), d: false });
      store.set(name, items);
      inp.value = '';
      renderList(name);
    });
  });

  /* ---------- Live-Feed Slots (Registry) ---------- */
  function renderFeedSlots() {
    const reg = window.HUB_REGISTRY;
    if (!reg) return;
    const sideEl = $('#sideSlots');
    if (sideEl) sideEl.innerHTML = reg.getSlots('side').map((s) => reg.renderSlotHtml(s)).join('');
    const homeEl = $('#homeSlotsGrid');
    if (homeEl) homeEl.innerHTML = reg.getSlots('home').map((s) => reg.renderSlotHtml(s)).join('');
    const sitesEl = $('#sitesSlotsGrid');
    if (sitesEl) sitesEl.innerHTML = reg.getSlots('sites').map((s) => reg.renderSlotHtml(s)).join('');
    const vaEl = $('#vaSlotsGrid');
    if (vaEl) vaEl.innerHTML = reg.getSlots('gibill').map((s) => reg.renderSlotHtml(s)).join('');
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-slot-action]');
    if (!btn) return;
    const action = btn.dataset.slotAction;
    const slotId = btn.dataset.slotId;
    if (action === 'refresh') window.HUB_REGISTRY.pollSlot(slotId);
    if (action === 'bind') openBinderModal(slotId);
  });

  function openBinderModal(preselectId) {
    const reg = window.HUB_REGISTRY;
    const sel = $('#bindSlotId');
    sel.innerHTML = reg
      .getSlots()
      .map((s) => `<option value="${s.slotId}">${s.slotId} — ${s.label}</option>`)
      .join('');
    if (preselectId) sel.value = preselectId;
    const sync = () => {
      const s = reg.getSlot(sel.value);
      if (!s) return;
      $('#bindSourceId').value = s.sourceId || '';
      $('#bindSourceType').value = s.sourceType || 'empty';
      $('#bindEndpoint').value = s.endpoint || '';
      $('#bindRefreshMs').value = s.refreshMs || 120000;
      $('#bindRenderer').value = s.renderer || 'auto';
    };
    sel.onchange = sync;
    sync();
    $('#modalBinder').hidden = false;
  }

  $('#formBinder').addEventListener('submit', (e) => {
    e.preventDefault();
    window.HUB_REGISTRY.bindSlot($('#bindSlotId').value, {
      sourceId: $('#bindSourceId').value.trim(),
      sourceType: $('#bindSourceType').value,
      endpoint: $('#bindEndpoint').value.trim(),
      refreshMs: Number($('#bindRefreshMs').value) || 120000,
      renderer: $('#bindRenderer').value
    });
    $('#modalBinder').hidden = true;
    toast('Slot binding saved');
  });

  $('#btnOpenPush').addEventListener('click', () => {
    const reg = window.HUB_REGISTRY;
    $('#pushSlotId').innerHTML = reg
      .getSlots()
      .map((s) => `<option value="${s.slotId}">${s.slotId} — ${s.label}</option>`)
      .join('');
    $('#pushSlotId').value = 'home-brief';
    $('#modalPush').hidden = false;
  });

  $('#formPush').addEventListener('submit', (e) => {
    e.preventDefault();
    window.HUB_REGISTRY.pushToSlot($('#pushSlotId').value, {
      sender: $('#pushSender').value.trim() || 'Agent',
      headline: $('#pushHeadline').value.trim() || 'Update',
      body: $('#pushBody').value
    });
    $('#modalPush').hidden = true;
    toast('Payload pushed to slot');
  });

  $('#btnPollAllSlots').addEventListener('click', () => {
    window.HUB_REGISTRY.startAll();
    toast('Polling all configured live slots…');
  });

  /* ---------- VA / Claims Gate Context Panel ---------- */
  function renderClaimsGatePanel() {
    const box = $('#claimsGateBox');
    const gate = window.HUB_VA_GATE;
    if (!box || !gate) return;
    updateVaDeskPill();

    if (!gate.isUnlocked()) {
      const hasPass = gate.hasPassphraseConfigured();
      box.innerHTML = `
        <div class="head"><span class="label" style="color:var(--amber)">VA / CLAIMS GATE · LOCKED</span><span class="pill bad">LOCKED</span></div>
        <p class="sub" style="margin:6px 0;">Sensitive VA/Claims data is locked by default and kept strictly local (localStorage + Browser File API). No silent unlock.</p>
        <form id="vaGateForm" class="addrow" style="max-width:420px;">
          <input type="password" id="vaGatePass" placeholder="${hasPass ? 'Enter passphrase to unlock…' : 'Create local passphrase (min 4 chars)…'}" required />
          <button type="submit" class="send">${hasPass ? 'UNLOCK' : 'SET & UNLOCK'}</button>
        </form>
      `;
      $('#vaGateForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const pw = $('#vaGatePass').value;
        const r = hasPass ? await gate.unlock(pw) : await gate.setPassphrase(pw);
        if (!r.ok) {
          toast(r.error);
          logActivity('sec', 'VA GATE', r.error);
        } else {
          toast('VA / Claims Gate unlocked for this session');
          logActivity('sec', 'VA GATE', 'Unlocked explicitly by user');
          renderClaimsGatePanel();
        }
      });
      return;
    }

    const data = gate.loadLocalData();
    box.innerHTML = `
      <div class="head">
        <span class="label" style="color:var(--good)">VA / CLAIMS GATE · UNLOCKED (LOCAL ONLY)</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="vbtn good" id="openClaimsWinBtn">OPEN CLAIMS DESK WINDOW</button>
          <button type="button" class="vbtn crit" id="lockVaGateBtn">LOCK NOW</button>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px;">
        <div>
          <label class="sub">Local Notes (auto-saved to localStorage)</label>
          <textarea id="vaLocalNotes" rows="5" style="width:100%;margin-top:4px;background:var(--panel-2);border:1px solid var(--line);color:var(--fg);padding:6px;border-radius:4px;">${window.HUB_UTILS.escapeHtml(data.notes)}</textarea>
        </div>
        <div>
          <label class="sub">Local File Read (Browser File API · sanitized before AI)</label>
          <input type="file" id="vaLocalFileIn" accept=".txt,.md,.csv,.json" style="margin-top:6px;display:block;" />
          <div id="vaFilePreview" class="sub" style="margin-top:6px;white-space:pre-wrap;">Select a local file to inspect locally or send sanitized text to Resident AI.</div>
          <button type="button" class="vbtn amber" id="vaSendSanitizedBtn" hidden style="margin-top:6px;">SEND SANITIZED TEXT TO AI</button>
        </div>
      </div>
    `;

    $('#openClaimsWinBtn').addEventListener('click', () => openDeskWindow('va'));
    $('#lockVaGateBtn').addEventListener('click', () => {
      gate.lock();
      logActivity('sec', 'VA GATE', 'Locked by user');
      renderClaimsGatePanel();
      toast('VA / Claims Gate locked');
    });
    $('#vaLocalNotes').addEventListener('input', (e) => {
      data.notes = e.target.value;
      gate.saveLocalData(data);
    });

    let lastSanitizedFile = null;
    $('#vaLocalFileIn').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const res = await gate.readLocalFileWithSanitizer(f);
      if (res.ok) {
        lastSanitizedFile = res;
        $('#vaFilePreview').textContent = `Loaded "${res.name}" (${res.size} bytes). Sanitizer found ${res.redactedCount} PII item(s) [${res.categories.join(', ') || 'none'}].`;
        $('#vaSendSanitizedBtn').hidden = false;
      }
    });

    $('#vaSendSanitizedBtn').addEventListener('click', () => {
      if (!lastSanitizedFile) return;
      pendingAttachment = {
        name: lastSanitizedFile.name,
        sanitizedText: lastSanitizedFile.sanitizedText.slice(0, 6000),
        redactedCount: lastSanitizedFile.redactedCount,
        categories: lastSanitizedFile.categories
      };
      $('#attachBadge').textContent = `Attached: ${lastSanitizedFile.name} (${lastSanitizedFile.redactedCount} PII stripped)`;
      $('#attachBadge').hidden = false;
      $('#clearAttachBtn').hidden = false;
      setContext('command');
      toast('Sanitized file attached to Resident AI command bar');
    });
  }

  /* ---------- Sites & Ops Panel ---------- */
  function renderSitesPanel() {
    const el = $('#sitesOpsBox');
    if (!el) return;
    const sites = [
      { name: 'boaxorg.com', url: 'https://boaxorg.com', status: 'LIVE' },
      { name: 'clearvamath.com', url: 'https://clearvamath.com', status: 'LIVE' },
      { name: 'veteran-education-planner', url: 'https://github.com/carrissii-lgtm/veteran-education-planner', status: 'BUILDING' }
    ];
    el.innerHTML = `
      <div class="head"><span class="label">SITES & REPOS</span><span class="sub">Cloudflare .com ref: $11.17/yr</span></div>
      <ul class="slot-list" style="margin-top:6px;">
        ${sites
          .map(
            (s) =>
              `<li style="display:flex;justify-content:space-between;align-items:center;"><span><strong>${s.name}</strong> · <a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.url}</a></span><span class="pill ${s.status === 'LIVE' ? 'ok' : 'attn'}">${s.status}</span></li>`
          )
          .join('')}
      </ul>
    `;
  }

  /* ---------- Helper & AI Config Modal ---------- */
  $('#btnHelperCfg').addEventListener('click', () => {
    $('#cfgHelperUrl').value = HELPER_URL;
    $('#cfgAiUrl').value = AI_ENDPOINT;
    $('#modalHelper').hidden = false;
  });

  $('#formHelperCfg').addEventListener('submit', (e) => {
    e.preventDefault();
    HELPER_URL = $('#cfgHelperUrl').value.trim() || 'http://127.0.0.1:8765';
    AI_ENDPOINT = $('#cfgAiUrl').value.trim();
    store.set('helperUrl', HELPER_URL);
    store.set('aiEndpoint', AI_ENDPOINT);
    $('#modalHelper').hidden = true;
    toast('Helper & AI configuration saved');
    pollHelper();
  });

  /* ---------- Modal Close Handlers ---------- */
  $$('[data-close-modal]').forEach((b) => {
    b.addEventListener('click', () => {
      $('#' + b.dataset.closeModal).hidden = true;
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $$('.modal').forEach((m) => (m.hidden = true));
    }
  });

  /* ---------- Boot ---------- */
  function boot() {
    renderList('notes');
    renderList('todo');
    renderDeskCards();
    renderActivity();
    updateSanitizerStatus(null);

    if (window.HUB_REGISTRY) {
      window.HUB_REGISTRY.onChange(() => renderFeedSlots());
      renderFeedSlots();
      window.HUB_REGISTRY.startAll();
    }

    pollHelper();
    setInterval(pollHelper, 5000);
    setInterval(renderDeskCards, 60000);
    logActivity('info', 'SYSTEM', 'Nicholas Command Hub initialized');
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
