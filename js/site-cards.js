/* ==========================================================================
   Site-card config and renderer for Command Hub v2.
   Only cards with render: true are drawn. Peptide and school are placeholders.
   sourceUrl: a GitHub (or other) docs/repo URL, or a file:/// path that only
   works when the hub is opened locally. Never guess a URL; leave null and
   the Source docs button stays disabled with "source not linked yet".
   ========================================================================== */
(function () {
  'use strict';

  const CT_TZ = 'America/Chicago';
  const ERROR_SHARE_THRESHOLD = 0.05;

  /**
   * Site-card config. Add sourceUrl when a repo or local docs path is confirmed.
   */
  const SITE_CARDS = [
    {
      id: 'clear-va-math',
      title: 'Clear VA Math',
      url: 'https://clearvamath.com',
      render: true,
      snapshotPath: 'feeds/clearvamath.json',
      // Looked up 2026-11-24: Cloudflare Pages project "va-calculator" has
      // source: null (no connected Git repo). GitHub user carrissii-lgtm has
      // no va-calculator / clearvamath repository. No confirmed Windows
      // project folder in existing records. Do not invent a path.
      sourceUrl: null,
      probe: {
        url: 'https://clearvamath.com',
        mode: 'no-cors',
        timeoutMs: 8000,
        intervalMs: 3 * 60 * 1000
      },
      mountId: 'siteCardClearVaMath'
    },
    {
      id: 'peptide',
      title: 'Peptide Calculator',
      url: null,
      render: false,
      sourceUrl: null, // placeholder: set when a source repo or local docs path is confirmed
      note: 'Future site card. Do not render until asked.'
    },
    {
      id: 'school',
      title: 'School',
      url: null,
      render: false,
      sourceUrl: null, // placeholder: set when a source repo or local docs path is confirmed
      note: 'Future site card. Do not render until asked.'
    }
  ];

  window.HUB_SITE_CARDS = SITE_CARDS;

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatCount(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return Math.round(n).toLocaleString('en-US');
  }

  function formatSnapshotCT(iso, fallbackCT) {
    if (fallbackCT) return fallbackCT;
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      const datePart = d.toLocaleDateString('en-US', {
        timeZone: CT_TZ,
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });
      const timePart = d.toLocaleTimeString('en-US', {
        timeZone: CT_TZ,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      });
      return datePart + ', ' + timePart + ' CT';
    } catch {
      return iso;
    }
  }

  function fiveXxShare(windowStats) {
    if (!windowStats) return 0;
    if (typeof windowStats.status5xxShare === 'number') return windowStats.status5xxShare;
    const total = windowStats.adaptiveTotal || 0;
    const err = windowStats.status5xx || 0;
    return total ? err / total : 0;
  }

  async function loadSnapshot(card) {
    if (card.snapshotPath) {
      try {
        const res = await fetch(card.snapshotPath, { cache: 'no-store' });
        if (res.ok) return await res.json();
      } catch {
        // file:// or missing file — fall through to embedded copy
      }
    }
    if (window.CVM_SNAPSHOT && card.id === 'clear-va-math') return window.CVM_SNAPSHOT;
    return null;
  }

  async function probeSite(probe) {
    const timeoutMs = (probe && probe.timeoutMs) || 8000;
    const url = probe && probe.url;
    if (!url) return { result: 'down', reason: 'no probe url' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      await fetch(url, {
        mode: 'no-cors',
        cache: 'no-store',
        signal: ctrl.signal
      });
      // Opaque success: the request resolved, but HTTP status is unreadable.
      return { result: 'up', reason: 'opaque' };
    } catch (err) {
      const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
      return { result: 'down', reason: aborted ? 'timeout' : 'network' };
    } finally {
      clearTimeout(timer);
    }
  }

  function resolveStatus(probe, snapshot) {
    if (probe.result === 'down') {
      return { label: 'Down', tone: 'down', key: 'down' };
    }
    const share = fiveXxShare(snapshot && snapshot.windows && snapshot.windows.last24h);
    const threshold = (snapshot && snapshot.errorShareThreshold) || ERROR_SHARE_THRESHOLD;
    if (share >= threshold) {
      return { label: 'Errors', tone: 'errors', key: 'errors' };
    }
    return { label: 'Up', tone: 'up', key: 'up' };
  }

  function statsHtml(snapshot) {
    if (!snapshot || !snapshot.windows || !snapshot.windows.last24h) {
      return {
        primary: 'stats unavailable',
        secondary: '',
        note: 'Cloudflare analytics could not be loaded for this card.'
      };
    }
    const d = snapshot.windows.last24h;
    const w7 = snapshot.windows.last7d;
    const primary = formatCount(d.uniques) + ' unique / ' + formatCount(d.requests) + ' requests';
    let secondary = d.label || 'last 24h';
    if (w7 && typeof w7.uniques === 'number' && typeof w7.requests === 'number') {
      secondary +=
        ' · ' +
        formatCount(w7.uniques) +
        ' unique / ' +
        formatCount(w7.requests) +
        ' requests last 7d';
    }
    const stamp = formatSnapshotCT(snapshot.fetchedAt, snapshot.fetchedAtCT);
    const note =
      (snapshot.note || 'Snapshot, refreshed about twice a day, not fully live,') +
      ' ' +
      stamp;
    return { primary, secondary, note };
  }

  function renderCard(mount, card, snapshot, status) {
    const stats = statsHtml(snapshot);
    const sourceUrl = card.sourceUrl;
    const sourceBtn = sourceUrl
      ? '<a class="vbtn" href="' +
        escapeHtml(sourceUrl) +
        '" target="_blank" rel="noopener noreferrer">Source docs</a>'
      : '<button type="button" class="vbtn" disabled title="Source not linked yet">Source docs</button>';
    const openBtn = card.url
      ? '<a class="vbtn good" href="' +
        escapeHtml(card.url) +
        '" target="_blank" rel="noopener noreferrer">Open site</a>'
      : '';

    const statusHint =
      'Live check can’t read HTTP status (opaque). Error counts come from the snapshot.';

    mount.innerHTML =
      '<div class="site-card-head">' +
      '<span class="label site-card-title">' +
      escapeHtml(card.title) +
      '</span>' +
      '<span class="live-dot" title="Live site" aria-hidden="true"></span>' +
      '<span class="sub live-tag">LIVE</span>' +
      '</div>' +
      '<div class="site-card-status site-card-status--' +
      escapeHtml(status.tone) +
      '" id="' +
      escapeHtml(card.id) +
      '-status" title="' +
      escapeHtml(statusHint) +
      '">' +
      escapeHtml(status.label) +
      '</div>' +
      '<div class="site-card-stats num" id="' +
      escapeHtml(card.id) +
      '-stats">' +
      escapeHtml(stats.primary) +
      '</div>' +
      '<div class="sub site-card-window">' +
      escapeHtml(stats.secondary) +
      '</div>' +
      '<div class="site-card-actions">' +
      openBtn +
      sourceBtn +
      '</div>' +
      '<div class="sub site-card-note">' +
      escapeHtml(stats.note) +
      '</div>' +
      '<div class="sub site-card-hint">' +
      escapeHtml(statusHint) +
      '</div>';
  }

  async function refreshCard(card) {
    const mount = document.getElementById(card.mountId);
    if (!mount) return;
    const snapshot = await loadSnapshot(card);
    const probe = await probeSite(card.probe);
    const status = resolveStatus(probe, snapshot);
    renderCard(mount, card, snapshot, status);
  }

  function initSiteCards() {
    const cards = SITE_CARDS.filter((c) => c.render);
    cards.forEach((card) => {
      refreshCard(card);
      const interval = (card.probe && card.probe.intervalMs) || 3 * 60 * 1000;
      setInterval(() => refreshCard(card), interval);
    });
  }

  window.initHubSiteCards = initSiteCards;
})();
