/* ==========================================================================
   NICHOLAS COMMAND HUB — Explicit VA / Claims Passphrase Gate (js/va-gate.js)
   - Locked by default on every load. No silent unlock.
   - Passphrase hash (SHA-256) stored in localStorage.
   - Session unlock token stored in sessionStorage (cleared when tab closes or locked).
   - VA/Claims data stays strictly local (localStorage + Browser File API).
   ========================================================================== */

(function () {
  'use strict';

  const HASH_KEY = 'nch_va_gate_hash_v1';
  const SESSION_KEY = 'nch_va_gate_unlocked_v1';
  const DATA_KEY = 'nch_va_claims_local_v1';

  async function sha256Hex(text) {
    const enc = new TextEncoder().encode(String(text));
    const buf = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function hasPassphraseConfigured() {
    return Boolean(localStorage.getItem(HASH_KEY));
  }

  function isUnlocked() {
    return sessionStorage.getItem(SESSION_KEY) === '1' && hasPassphraseConfigured();
  }

  async function setPassphrase(passphrase) {
    const p = String(passphrase || '').trim();
    if (p.length < 4) {
      return { ok: false, error: 'Passphrase must be at least 4 characters.' };
    }
    const hash = await sha256Hex(p);
    localStorage.setItem(HASH_KEY, hash);
    sessionStorage.setItem(SESSION_KEY, '1');
    return { ok: true };
  }

  async function unlock(passphrase) {
    const stored = localStorage.getItem(HASH_KEY);
    if (!stored) {
      return { ok: false, error: 'No passphrase configured yet. Set one first.' };
    }
    const hash = await sha256Hex(String(passphrase || '').trim());
    if (hash !== stored) {
      return { ok: false, error: 'Incorrect passphrase. Gate remains locked.' };
    }
    sessionStorage.setItem(SESSION_KEY, '1');
    return { ok: true };
  }

  function lock() {
    sessionStorage.removeItem(SESSION_KEY);
  }

  function loadLocalData() {
    if (!isUnlocked()) return null;
    try {
      const raw = localStorage.getItem(DATA_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return {
      notes: '[EXAMPLE PLACEHOLDER — Local Only]\nKeep personal VA claim notes, SCO contacts, and checklists here. Nothing leaves this browser unless you explicitly send sanitized text.',
      checklist: [
        { id: 'va-1', text: '[EXAMPLE PLACEHOLDER] Verify official VA.gov enrollment / COE docs', done: false },
        { id: 'va-2', text: '[EXAMPLE PLACEHOLDER] Confirm SCO certification dates', done: false }
      ],
      attachedFiles: []
    };
  }

  function saveLocalData(data) {
    if (!isUnlocked()) return false;
    try {
      localStorage.setItem(DATA_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Reads a local file via the Browser File API and returns both raw local preview
   * and sanitized AI-safe text.
   * @param {File} file
   */
  async function readLocalFileWithSanitizer(file) {
    if (!file) return { ok: false, error: 'No file selected.' };
    const rawText = await file.text();
    const sanitizer = window.HUB_SANITIZER;
    const result = sanitizer
      ? sanitizer.sanitizeText(rawText)
      : { sanitized: rawText, redactedCount: 0, categories: [], modified: false };
    return {
      ok: true,
      name: file.name,
      size: file.size,
      rawText,
      sanitizedText: result.sanitized,
      redactedCount: result.redactedCount,
      categories: result.categories
    };
  }

  window.HUB_VA_GATE = {
    hasPassphraseConfigured,
    isUnlocked,
    setPassphrase,
    unlock,
    lock,
    loadLocalData,
    saveLocalData,
    readLocalFileWithSanitizer
  };
})();
