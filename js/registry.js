/* ==========================================================================
   NICHOLAS COMMAND HUB — Live-Feed Slot & Source Registry (js/registry.js)
   Ported from v1.0 homebase-hub into JARVIS v1.2.1 HUD language.
   Supports: json-http, rss-or-atom, html-excerpt, manual-or-agent, empty
   States:   empty | loading | live | stale | error
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY_SLOTS = 'nch_slots_v2';
  const CT_TIMEZONE = 'America/Chicago';

  function formatCentralTime(isoString) {
    if (!isoString) return '—';
    try {
      const dt = new Date(isoString);
      return (
        dt.toLocaleString('en-US', {
          timeZone: CT_TIMEZONE,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        }) + ' CT'
      );
    } catch {
      return isoString;
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const DEFAULT_SLOTS = [
    {
      slotId: 'home-brief',
      label: 'HOME // AGENT BRIEF',
      region: 'home',
      sourceId: 'elon-brief-manual',
      sourceType: 'manual-or-agent',
      endpoint: '',
      refreshMs: 0,
      renderer: 'agent-brief',
      credentials: 'none',
      state: 'live',
      lastUpdatedIso: null,
      payload: {
        sender: 'System / Ready',
        headline: 'Command Brief Slot Ready',
        body: 'No agent push received yet. Use "AGENT PUSH" or window.HUB_REGISTRY.pushToSlot("home-brief", { sender, headline, body }).'
      },
      errorDetail: ''
    },
    {
      slotId: 'home-va-feed',
      label: 'HOME // VA FEDERAL REGISTER (LIVE JSON)',
      region: 'home',
      sourceId: 'federal-register-va',
      sourceType: 'json-http',
      endpoint:
        'https://www.federalregister.gov/api/v1/documents.json?conditions%5Bagencies%5D%5B%5D=veterans-affairs-department&per_page=3',
      refreshMs: 300000,
      renderer: 'va-register-list',
      credentials: 'none',
      state: 'empty',
      lastUpdatedIso: null,
      payload: null,
      errorDetail: ''
    },
    {
      slotId: 'home-open-slot',
      label: 'HOME // OPEN SLOT #1',
      region: 'home',
      sourceId: '',
      sourceType: 'empty',
      endpoint: '',
      refreshMs: 120000,
      renderer: 'auto',
      credentials: 'none',
      state: 'empty',
      lastUpdatedIso: null,
      payload: null,
      errorDetail: ''
    },
    {
      slotId: 'side-github-status',
      label: 'SIDE // GITHUB STATUS (LIVE JSON)',
      region: 'side',
      sourceId: 'github-status',
      sourceType: 'json-http',
      endpoint: 'https://www.githubstatus.com/api/v2/status.json',
      refreshMs: 120000,
      renderer: 'github-status',
      credentials: 'none',
      state: 'empty',
      lastUpdatedIso: null,
      payload: null,
      errorDetail: ''
    },
    {
      slotId: 'side-open-slot',
      label: 'SIDE // OPEN SLOT (ALERTS / FEEDS)',
      region: 'side',
      sourceId: '',
      sourceType: 'empty',
      endpoint: '',
      refreshMs: 120000,
      renderer: 'auto',
      credentials: 'none',
      state: 'empty',
      lastUpdatedIso: null,
      payload: null,
      errorDetail: ''
    },
    {
      slotId: 'sites-repo-feed',
      label: 'SITES // VEP REPO API PROBE',
      region: 'sites',
      sourceId: 'github-vep-repo',
      sourceType: 'json-http',
      endpoint: 'https://api.github.com/repos/carrissii-lgtm/veteran-education-planner',
      refreshMs: 180000,
      renderer: 'github-repo',
      credentials: 'none',
      state: 'empty',
      lastUpdatedIso: null,
      payload: null,
      errorDetail: ''
    },
    {
      slotId: 'gibill-open-slot',
      label: 'CLAIMS // OPEN WORKSPACE SLOT',
      region: 'gibill',
      sourceId: '',
      sourceType: 'empty',
      endpoint: '',
      refreshMs: 300000,
      renderer: 'auto',
      credentials: 'none',
      state: 'empty',
      lastUpdatedIso: null,
      payload: null,
      errorDetail: ''
    }
  ];

  class SlotRegistryEngine {
    constructor() {
      this.slots = this.loadSlots();
      this.timers = new Map();
      this.listeners = new Set();
      this.staleInterval = null;
    }

    loadSlots() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY_SLOTS);
        if (!raw) return structuredClone(DEFAULT_SLOTS);
        const saved = JSON.parse(raw);
        if (!Array.isArray(saved) || saved.length === 0) return structuredClone(DEFAULT_SLOTS);
        const byId = new Map(saved.map((s) => [s.slotId, s]));
        return DEFAULT_SLOTS.map((def) => {
          const existing = byId.get(def.slotId);
          return existing ? { ...def, ...existing } : structuredClone(def);
        });
      } catch {
        return structuredClone(DEFAULT_SLOTS);
      }
    }

    saveSlots() {
      try {
        localStorage.setItem(STORAGE_KEY_SLOTS, JSON.stringify(this.slots));
      } catch {}
    }

    resetDefaults() {
      this.stopAll();
      this.slots = structuredClone(DEFAULT_SLOTS);
      this.saveSlots();
      this.startAll();
      this.notify();
    }

    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    notify() {
      for (const fn of this.listeners) {
        try {
          fn(this.slots);
        } catch (err) {
          console.error('Slot listener error:', err);
        }
      }
    }

    getSlots(region = null) {
      return region ? this.slots.filter((s) => s.region === region) : this.slots;
    }

    getSlot(slotId) {
      return this.slots.find((s) => s.slotId === slotId) || null;
    }

    bindSlot(slotId, config) {
      const slot = this.getSlot(slotId);
      if (!slot) return false;

      if (this.timers.has(slotId)) {
        clearInterval(this.timers.get(slotId));
        this.timers.delete(slotId);
      }

      slot.sourceId = config.sourceId || '';
      slot.sourceType = config.sourceType || 'empty';
      slot.endpoint = config.endpoint || '';
      slot.refreshMs = Number(config.refreshMs) || 120000;
      slot.renderer = config.renderer || 'auto';
      slot.credentials = 'none';
      slot.errorDetail = '';

      if (slot.sourceType === 'empty') {
        slot.state = 'empty';
        slot.payload = null;
        slot.lastUpdatedIso = null;
        this.saveSlots();
        this.notify();
        return true;
      }

      if (slot.sourceType === 'manual-or-agent') {
        slot.state = slot.payload ? 'live' : 'empty';
        this.saveSlots();
        this.notify();
        return true;
      }

      this.saveSlots();
      this.pollSlot(slotId);
      this.scheduleSlot(slot);
      return true;
    }

    pushToSlot(slotId, data) {
      const slot = this.getSlot(slotId);
      if (!slot) return false;

      slot.sourceType = 'manual-or-agent';
      slot.sourceId = slot.sourceId || 'agent-push';
      slot.renderer = slot.renderer === 'auto' ? 'agent-brief' : slot.renderer;
      slot.payload = data;
      slot.lastUpdatedIso = new Date().toISOString();
      slot.state = 'live';
      slot.errorDetail = '';
      this.saveSlots();
      this.notify();
      return true;
    }

    scheduleSlot(slot) {
      if (this.timers.has(slot.slotId)) {
        clearInterval(this.timers.get(slot.slotId));
        this.timers.delete(slot.slotId);
      }
      if (
        (slot.sourceType === 'json-http' ||
          slot.sourceType === 'rss-or-atom' ||
          slot.sourceType === 'html-excerpt') &&
        slot.endpoint &&
        slot.refreshMs >= 5000 &&
        slot.renderer !== 'iframe-embed'
      ) {
        const id = setInterval(() => this.pollSlot(slot.slotId), slot.refreshMs);
        this.timers.set(slot.slotId, id);
      }
    }

    startAll() {
      this.slots.forEach((slot) => {
        if (
          slot.sourceType === 'json-http' ||
          slot.sourceType === 'rss-or-atom' ||
          slot.sourceType === 'html-excerpt'
        ) {
          this.pollSlot(slot.slotId);
          this.scheduleSlot(slot);
        }
      });
      if (this.staleInterval) clearInterval(this.staleInterval);
      this.staleInterval = setInterval(() => this.checkStaleness(), 15000);
    }

    stopAll() {
      for (const timer of this.timers.values()) clearInterval(timer);
      this.timers.clear();
      if (this.staleInterval) clearInterval(this.staleInterval);
    }

    checkStaleness() {
      const now = Date.now();
      let changed = false;
      for (const slot of this.slots) {
        if (
          slot.state === 'live' &&
          slot.lastUpdatedIso &&
          slot.refreshMs > 0 &&
          slot.sourceType !== 'manual-or-agent'
        ) {
          const age = now - new Date(slot.lastUpdatedIso).getTime();
          if (age > slot.refreshMs * 2.2) {
            slot.state = 'stale';
            changed = true;
          }
        }
      }
      if (changed) this.notify();
    }

    async pollSlot(slotId) {
      const slot = this.getSlot(slotId);
      if (!slot) return;

      if (slot.sourceType === 'empty') {
        slot.state = 'empty';
        this.notify();
        return;
      }

      if (slot.sourceType === 'manual-or-agent') {
        slot.state = slot.payload ? 'live' : 'empty';
        this.notify();
        return;
      }

      if (!slot.endpoint) {
        slot.state = 'error';
        slot.errorDetail = 'No endpoint URL configured.';
        this.notify();
        return;
      }

      if (slot.sourceType === 'html-excerpt' && slot.renderer === 'iframe-embed') {
        slot.state = 'live';
        slot.lastUpdatedIso = new Date().toISOString();
        slot.payload = { iframeUrl: slot.endpoint };
        slot.errorDetail = '';
        this.saveSlots();
        this.notify();
        return;
      }

      slot.state = 'loading';
      this.notify();

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(slot.endpoint, {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
        }

        if (slot.sourceType === 'json-http') {
          slot.payload = await res.json();
        } else if (slot.sourceType === 'rss-or-atom') {
          slot.payload = this.parseFeedXml(await res.text());
        } else if (slot.sourceType === 'html-excerpt') {
          slot.payload = this.extractHtmlExcerpt(await res.text(), slot.endpoint);
        }

        slot.state = 'live';
        slot.lastUpdatedIso = new Date().toISOString();
        slot.errorDetail = '';
      } catch (err) {
        slot.state = 'error';
        const msg = err && err.message ? err.message : String(err);
        if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Load failed')) {
          slot.errorDetail =
            'Fetch blocked (CORS restriction or offline). Use a CORS-enabled JSON/RSS endpoint, switch html-excerpt to iframe-embed, or push via manual-or-agent.';
        } else {
          slot.errorDetail = msg;
        }
      }

      this.saveSlots();
      this.notify();
    }

    parseFeedXml(xmlText) {
      const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
      if (doc.querySelector('parsererror')) throw new Error('Invalid RSS/Atom XML response');

      const rssItems = Array.from(doc.querySelectorAll('item')).slice(0, 5);
      if (rssItems.length > 0) {
        return {
          feedType: 'rss',
          items: rssItems.map((el) => ({
            title: el.querySelector('title')?.textContent?.trim() || 'Untitled',
            link: el.querySelector('link')?.textContent?.trim() || '',
            date: el.querySelector('pubDate')?.textContent?.trim() || ''
          }))
        };
      }

      const atomEntries = Array.from(doc.querySelectorAll('entry')).slice(0, 5);
      return {
        feedType: 'atom',
        items: atomEntries.map((el) => ({
          title: el.querySelector('title')?.textContent?.trim() || 'Untitled',
          link: el.querySelector('link')?.getAttribute('href') || '',
          date: el.querySelector('updated')?.textContent?.trim() || ''
        }))
      };
    }

    extractHtmlExcerpt(htmlText, url) {
      const doc = new DOMParser().parseFromString(htmlText, 'text/html');
      const title = doc.querySelector('title')?.textContent?.trim() || url;
      const bodyText = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260);
      return { title, excerpt: bodyText || 'No readable text excerpt found.' };
    }

    renderSlotHtml(slot) {
      const pillClass = {
        empty: 'idle',
        loading: 'attn',
        live: 'ok',
        stale: 'attn',
        error: 'bad'
      }[slot.state] || 'idle';

      const updatedCT = slot.lastUpdatedIso ? formatCentralTime(slot.lastUpdatedIso) : 'Never';
      const metaText =
        slot.sourceType === 'empty'
          ? 'UNWIRED SLOT · READY FOR BINDING'
          : `${slot.sourceType.toUpperCase()} · ${slot.sourceId || 'custom'}`;

      let bodyHtml = '';
      if (slot.state === 'empty') {
        bodyHtml = `<div class="sub">Open slot. Bind a <code>json-http</code>, <code>rss-or-atom</code>, <code>html-excerpt</code>, or <code>manual-or-agent</code> source.</div>`;
      } else if (slot.state === 'loading' && !slot.payload) {
        bodyHtml = `<div class="sub">Polling endpoint…</div>`;
      } else if (slot.state === 'error') {
        bodyHtml = `<div class="slot-err"><strong>Error:</strong> ${escapeHtml(slot.errorDetail)}<div class="sub" style="margin-top:3px;">${escapeHtml(slot.endpoint || '—')}</div></div>`;
      } else {
        bodyHtml = this.renderPayload(slot);
      }

      return `
        <article class="slot-card" data-slot-id="${escapeHtml(slot.slotId)}" data-state="${escapeHtml(slot.state)}">
          <div class="slot-head">
            <div class="slot-title-wrap">
              <div class="label">${escapeHtml(slot.label)}</div>
              <div class="sub" style="font-size:10.5px;">${escapeHtml(metaText)}</div>
            </div>
            <span class="pill ${pillClass}">${escapeHtml(slot.state.toUpperCase())}</span>
          </div>
          <div class="slot-body">${bodyHtml}</div>
          <div class="slot-foot">
            <span class="sub" style="font-size:10.5px;">${escapeHtml(updatedCT)}</span>
            <div class="slot-actions">
              ${
                slot.sourceType !== 'empty' && slot.sourceType !== 'manual-or-agent'
                  ? `<button type="button" class="vbtn" data-slot-action="refresh" data-slot-id="${escapeHtml(slot.slotId)}">REFRESH</button>`
                  : ''
              }
              <button type="button" class="vbtn" data-slot-action="bind" data-slot-id="${escapeHtml(slot.slotId)}">
                ${slot.sourceType === 'empty' ? 'BIND' : 'CONFIG'}
              </button>
            </div>
          </div>
        </article>`;
    }

    renderPayload(slot) {
      const p = slot.payload;
      if (!p) return '<div class="sub">No payload received yet.</div>';

      if (slot.renderer === 'iframe-embed' && p.iframeUrl) {
        return `<iframe class="slot-iframe" src="${escapeHtml(p.iframeUrl)}" sandbox="allow-scripts allow-same-origin" title="${escapeHtml(slot.label)}"></iframe>`;
      }

      if (slot.renderer === 'agent-brief' || slot.sourceType === 'manual-or-agent') {
        return `<div><strong style="color:var(--amber)">${escapeHtml(p.headline || 'Agent Update')}</strong> <span class="tag">${escapeHtml(p.sender || 'Agent')}</span><div style="margin-top:4px;white-space:pre-wrap;font-size:12.5px;">${escapeHtml(p.body || '')}</div></div>`;
      }

      if (slot.renderer === 'va-register-list' && Array.isArray(p.results)) {
        const items = p.results
          .slice(0, 3)
          .map(
            (doc) =>
              `<li><a href="${escapeHtml(doc.html_url || '#')}" target="_blank" rel="noopener noreferrer">${escapeHtml(doc.title)}</a><div class="sub" style="font-size:10.5px;">${escapeHtml(doc.type || 'Notice')} · ${escapeHtml(doc.publication_date || '—')}</div></li>`
          )
          .join('');
        return `<ul class="slot-list">${items}</ul>`;
      }

      if (slot.renderer === 'github-status' && p.status) {
        const ind = p.status.indicator || 'unknown';
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;"><span><strong>GitHub:</strong> ${escapeHtml(p.status.description || 'Unknown')}</span><span class="pill ${ind === 'none' ? 'ok' : 'attn'}">${escapeHtml(ind)}</span></div>`;
      }

      if (slot.renderer === 'github-repo' && p.full_name) {
        return `<div style="font-size:12.5px;"><strong>${escapeHtml(p.full_name)}</strong><div class="sub" style="font-size:10.5px;">Stars: ${escapeHtml(p.stargazers_count)} · Issues: ${escapeHtml(p.open_issues_count)} · Branch: ${escapeHtml(p.default_branch)}</div></div>`;
      }

      if ((slot.renderer === 'rss-list' || slot.sourceType === 'rss-or-atom') && Array.isArray(p.items)) {
        const items = p.items
          .map(
            (it) =>
              `<li>${it.link ? `<a href="${escapeHtml(it.link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(it.title)}</a>` : escapeHtml(it.title)}${it.date ? `<div class="sub" style="font-size:10.5px;">${escapeHtml(it.date)}</div>` : ''}</li>`
          )
          .join('');
        return `<ul class="slot-list">${items || '<li>No items in feed.</li>'}</ul>`;
      }

      if (slot.sourceType === 'html-excerpt' && p.excerpt) {
        return `<div style="font-size:12.5px;"><strong>${escapeHtml(p.title)}</strong><div class="sub" style="margin-top:3px;">${escapeHtml(p.excerpt)}</div></div>`;
      }

      return `<pre class="sub" style="margin:0;white-space:pre-wrap;font-size:11px;">${escapeHtml(JSON.stringify(p, null, 2).slice(0, 280))}</pre>`;
    }
  }

  window.HUB_REGISTRY = new SlotRegistryEngine();
  window.HUB_UTILS = { formatCentralTime, escapeHtml };
})();
