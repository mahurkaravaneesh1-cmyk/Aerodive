const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MIN_SLOTS = 8;
const MAX_SLOTS = 16;
const DEFAULT_COOLDOWN_MS = 60 * 1000; // 60 seconds default cooldown for 429 RESOURCE_EXHAUSTED
const MIN_COOLDOWN_MS = 15 * 1000;
const MAX_COOLDOWN_MS = 10 * 60 * 1000;

class ApiKeyManager {
  constructor({ storePath, safeStorage = null, onChange = null, defaultCooldownMs = DEFAULT_COOLDOWN_MS } = {}) {
    this.storePath = storePath;
    this.safeStorage = safeStorage;
    this.onChange = onChange;
    this.defaultCooldownMs = defaultCooldownMs;
    this.keys = [];
    this.rotationIndex = -1;
    this.activeKeyId = null;
    this.cooldownTimer = null;
  }

  _canEncrypt() {
    try {
      return Boolean(
        this.safeStorage &&
        typeof this.safeStorage.isEncryptionAvailable === 'function' &&
        this.safeStorage.isEncryptionAvailable()
      );
    } catch (_) {
      return false;
    }
  }

  _encrypt(plaintext) {
    if (!plaintext) return { cipher: '', encrypted: false };
    if (this._canEncrypt()) {
      const buf = this.safeStorage.encryptString(plaintext);
      return { cipher: buf.toString('base64'), encrypted: true };
    }
    // Fallback obfuscation only when OS safeStorage is unavailable
    return { cipher: Buffer.from(plaintext, 'utf8').toString('base64'), encrypted: false };
  }

  _decrypt(cipher, encrypted) {
    if (!cipher) return '';
    try {
      const buf = Buffer.from(cipher, 'base64');
      if (encrypted && this._canEncrypt()) {
        return this.safeStorage.decryptString(buf);
      }
      if (!encrypted) {
        return buf.toString('utf8');
      }
    } catch (err) {
      console.error('Failed to decrypt API key:', err.message);
    }
    return '';
  }

  maskKey(rawKey) {
    const k = (rawKey || '').trim();
    if (!k) return '••••••••';
    if (k.length <= 10) {
      return `${k.slice(0, 2)}••••${k.slice(-2)}`;
    }
    return `${k.slice(0, 6)}••••••${k.slice(-4)}`;
  }

  load(legacyApiKey = '') {
    let loaded = null;
    try {
      if (this.storePath && fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, 'utf8');
        loaded = JSON.parse(raw);
      }
    } catch (err) {
      console.error('Failed to load API key store:', err.message);
    }

    if (loaded && Array.isArray(loaded.keys)) {
      this.rotationIndex = Number.isInteger(loaded.rotationIndex) ? loaded.rotationIndex : -1;
      this.keys = loaded.keys
        .map((entry, idx) => {
          const rawKey = this._decrypt(entry.encryptedKey || entry.cipher || '', Boolean(entry.encrypted));
          if (!rawKey) return null;
          const enabled = entry.enabled !== false;
          let status = entry.status || (enabled ? 'ready' : 'disabled');
          let cooldownUntil = entry.cooldownUntil || null;
          let lastError = entry.lastError || '';
          if (!enabled) {
            status = 'disabled';
          } else if (status === 'exhausted' && (!cooldownUntil || Date.now() >= cooldownUntil)) {
            status = 'ready';
            cooldownUntil = null;
            lastError = '';
          }
          return {
            id: entry.id || crypto.randomUUID(),
            label: entry.label || `Key ${idx + 1}`,
            apiKey: rawKey,
            enabled,
            status,
            usageCount: Number(entry.usageCount) || 0,
            lastUsedAt: entry.lastUsedAt || null,
            cooldownUntil,
            lastError
          };
        })
        .filter(Boolean);
    }

    // One-time migration from legacy single apiKey in config
    const trimmedLegacy = (legacyApiKey || '').trim();
    if (this.keys.length === 0 && trimmedLegacy) {
      this.keys.push({
        id: crypto.randomUUID(),
        label: 'Key 1 (Migrated)',
        apiKey: trimmedLegacy,
        enabled: true,
        status: 'ready',
        usageCount: 0,
        lastUsedAt: null,
        cooldownUntil: null,
        lastError: ''
      });
      this.save();
    }

    this.refreshExpiredCooldowns();
    this._syncCooldownWatcher();
    return this.getKeysForUI();
  }

  save() {
    if (!this.storePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const payload = {
        version: 1,
        rotationIndex: this.rotationIndex,
        keys: this.keys.map((k) => {
          const { cipher, encrypted } = this._encrypt(k.apiKey);
          return {
            id: k.id,
            label: k.label,
            encryptedKey: cipher,
            encrypted,
            enabled: k.enabled,
            status: k.status,
            usageCount: k.usageCount,
            lastUsedAt: k.lastUsedAt,
            cooldownUntil: k.cooldownUntil,
            lastError: k.lastError
          };
        })
      };
      const tmpPath = `${this.storePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.storePath);
    } catch (err) {
      console.error('Failed to save API key store:', err.message);
    }
  }

  _emitChange() {
    if (typeof this.onChange === 'function') {
      try {
        this.onChange({
          keys: this.getKeysForUI(),
          summary: this.getSummary()
        });
      } catch (_) {}
    }
  }

  _syncCooldownWatcher() {
    const hasExhausted = this.keys.some((k) => k.enabled && k.status === 'exhausted' && k.cooldownUntil);
    if (hasExhausted && !this.cooldownTimer) {
      this.cooldownTimer = setInterval(() => {
        const changed = this.refreshExpiredCooldowns();
        if (changed) {
          this.save();
          this._emitChange();
        }
        if (!this.keys.some((k) => k.enabled && k.status === 'exhausted' && k.cooldownUntil)) {
          this.stopCooldownWatcher();
        }
      }, 2000);
    } else if (!hasExhausted && this.cooldownTimer) {
      this.stopCooldownWatcher();
    }
  }

  stopCooldownWatcher() {
    if (this.cooldownTimer) {
      clearInterval(this.cooldownTimer);
      this.cooldownTimer = null;
    }
  }

  refreshExpiredCooldowns() {
    const now = Date.now();
    let changed = false;
    for (const k of this.keys) {
      if (k.status === 'exhausted' && (!k.cooldownUntil || now >= k.cooldownUntil)) {
        k.status = k.enabled ? 'ready' : 'disabled';
        k.cooldownUntil = null;
        k.lastError = '';
        changed = true;
      }
    }
    return changed;
  }

  getKeysForUI() {
    const now = Date.now();
    if (this.refreshExpiredCooldowns()) {
      this.save();
    }
    return this.keys.map((k, idx) => {
      const isActive = this.activeKeyId === k.id;
      const cooldownRemainingMs =
        k.status === 'exhausted' && k.cooldownUntil ? Math.max(0, k.cooldownUntil - now) : 0;
      return {
        id: k.id,
        slot: idx + 1,
        label: k.label,
        maskedKey: this.maskKey(k.apiKey),
        enabled: k.enabled,
        status: !k.enabled ? 'disabled' : isActive ? 'active' : k.status,
        usageCount: k.usageCount,
        lastUsedAt: k.lastUsedAt,
        cooldownUntil: k.cooldownUntil,
        cooldownRemainingMs,
        lastError: k.lastError || ''
      };
    });
  }

  getSummary() {
    const now = Date.now();
    this.refreshExpiredCooldowns();
    let enabled = 0;
    let ready = 0;
    let exhausted = 0;
    let invalid = 0;
    let disabled = 0;
    let nextCooldownRemainingMs = null;

    for (const k of this.keys) {
      if (!k.enabled) {
        disabled++;
        continue;
      }
      enabled++;
      if (k.status === 'exhausted') {
        exhausted++;
        if (k.cooldownUntil) {
          const rem = Math.max(0, k.cooldownUntil - now);
          if (nextCooldownRemainingMs === null || rem < nextCooldownRemainingMs) {
            nextCooldownRemainingMs = rem;
          }
        }
      } else if (k.status === 'invalid') {
        invalid++;
      } else {
        ready++;
      }
    }

    return {
      total: this.keys.length,
      enabled,
      ready,
      exhausted,
      invalid,
      disabled,
      activeKeyId: this.activeKeyId,
      minSlots: MIN_SLOTS,
      maxSlots: MAX_SLOTS,
      nextCooldownRemainingMs
    };
  }

  addKey({ label = '', apiKey = '', enabled = true } = {}) {
    const trimmed = (apiKey || '').trim();
    if (!trimmed) {
      return { ok: false, error: 'API key cannot be empty.' };
    }
    if (this.keys.length >= MAX_SLOTS) {
      return { ok: false, error: `Maximum of ${MAX_SLOTS} API key slots reached.` };
    }
    if (this.keys.some((k) => k.apiKey === trimmed)) {
      return { ok: false, error: 'This API key is already saved in another slot.' };
    }

    const slotNum = this.keys.length + 1;
    const entry = {
      id: crypto.randomUUID(),
      label: (label || '').trim() || `Key ${slotNum}`,
      apiKey: trimmed,
      enabled: Boolean(enabled),
      status: enabled ? 'ready' : 'disabled',
      usageCount: 0,
      lastUsedAt: null,
      cooldownUntil: null,
      lastError: ''
    };
    this.keys.push(entry);
    this.save();
    this._emitChange();
    return { ok: true, id: entry.id, keys: this.getKeysForUI(), summary: this.getSummary() };
  }

  updateKey(id, { label, apiKey, enabled } = {}) {
    const key = this.keys.find((k) => k.id === id);
    if (!key) return { ok: false, error: 'API key slot not found.' };

    if (typeof label === 'string') {
      key.label = label.trim() || key.label;
    }

    if (typeof apiKey === 'string' && apiKey.trim()) {
      const trimmed = apiKey.trim();
      if (this.keys.some((k) => k.id !== id && k.apiKey === trimmed)) {
        return { ok: false, error: 'Another slot already uses this API key.' };
      }
      if (trimmed !== key.apiKey) {
        key.apiKey = trimmed;
        key.status = key.enabled ? 'ready' : 'disabled';
        key.cooldownUntil = null;
        key.lastError = '';
      }
    }

    if (typeof enabled === 'boolean') {
      key.enabled = enabled;
      if (!enabled) {
        if (this.activeKeyId === key.id) this.activeKeyId = null;
        key.status = 'disabled';
      } else {
        if (key.status === 'disabled') key.status = 'ready';
        if (key.status === 'exhausted' && (!key.cooldownUntil || Date.now() >= key.cooldownUntil)) {
          key.status = 'ready';
          key.cooldownUntil = null;
          key.lastError = '';
        }
      }
    }

    this.save();
    this._syncCooldownWatcher();
    this._emitChange();
    return { ok: true, keys: this.getKeysForUI(), summary: this.getSummary() };
  }

  toggleKey(id, enabled) {
    return this.updateKey(id, { enabled: Boolean(enabled) });
  }

  deleteKey(id) {
    const idx = this.keys.findIndex((k) => k.id === id);
    if (idx === -1) return { ok: false, error: 'API key slot not found.' };

    if (this.activeKeyId === id) {
      this.activeKeyId = null;
    }
    this.keys.splice(idx, 1);
    if (this.keys.length === 0) {
      this.rotationIndex = -1;
    } else if (this.rotationIndex >= this.keys.length) {
      this.rotationIndex = this.keys.length - 1;
    }

    this.save();
    this._syncCooldownWatcher();
    this._emitChange();
    return { ok: true, keys: this.getKeysForUI(), summary: this.getSummary() };
  }

  isKeyEligible(k, now = Date.now()) {
    if (!k || !k.enabled) return false;
    if (k.status === 'invalid') return false;
    if (k.status === 'exhausted') {
      if (k.cooldownUntil && now < k.cooldownUntil) return false;
    }
    return true;
  }

  getAvailableCount() {
    this.refreshExpiredCooldowns();
    const now = Date.now();
    return this.keys.filter((k) => this.isKeyEligible(k, now)).length;
  }

  getNextAvailableKey(excludeIds = new Set()) {
    this.refreshExpiredCooldowns();
    if (this.keys.length === 0) return null;

    const now = Date.now();
    const total = this.keys.length;
    const start = ((this.rotationIndex + 1) % total + total) % total;

    for (let offset = 0; offset < total; offset++) {
      const idx = (start + offset) % total;
      const candidate = this.keys[idx];
      if (excludeIds.has(candidate.id)) continue;
      if (!this.isKeyEligible(candidate, now)) continue;

      this.rotationIndex = idx;
      this.activeKeyId = candidate.id;
      candidate.usageCount += 1;
      candidate.lastUsedAt = now;
      candidate.status = 'ready';
      candidate.lastError = '';
      this.save();
      this._emitChange();

      return {
        id: candidate.id,
        slot: idx + 1,
        label: candidate.label,
        maskedKey: this.maskKey(candidate.apiKey),
        apiKey: candidate.apiKey
      };
    }

    return null;
  }

  clearActiveKey(id = null) {
    if (!id || this.activeKeyId === id) {
      this.activeKeyId = null;
      this._emitChange();
    }
  }

  markExhausted(id, { cooldownMs, reason } = {}) {
    const key = this.keys.find((k) => k.id === id);
    if (!key) return;
    const duration = Math.max(
      MIN_COOLDOWN_MS,
      Math.min(MAX_COOLDOWN_MS, Number(cooldownMs) || this.defaultCooldownMs)
    );
    key.status = 'exhausted';
    key.cooldownUntil = Date.now() + duration;
    key.lastError = reason || '429 RESOURCE_EXHAUSTED';
    if (this.activeKeyId === id) this.activeKeyId = null;
    this.save();
    this._syncCooldownWatcher();
    this._emitChange();
  }

  markInvalid(id, reason = 'Invalid API key') {
    const key = this.keys.find((k) => k.id === id);
    if (!key) return;
    key.status = 'invalid';
    key.cooldownUntil = null;
    key.lastError = reason;
    if (this.activeKeyId === id) this.activeKeyId = null;
    this.save();
    this._syncCooldownWatcher();
    this._emitChange();
  }

  markReady(id) {
    const key = this.keys.find((k) => k.id === id);
    if (!key) return;
    key.status = key.enabled ? 'ready' : 'disabled';
    key.cooldownUntil = null;
    key.lastError = '';
    this.save();
    this._syncCooldownWatcher();
    this._emitChange();
  }

  getAvailabilityError() {
    const summary = this.getSummary();
    if (summary.total === 0) {
      return 'No Gemini API keys saved. Open Settings and add at least one Google AI Studio API key.';
    }
    if (summary.enabled === 0) {
      return 'All saved API keys are disabled. Enable at least one key in Settings.';
    }
    if (summary.exhausted > 0 && summary.ready === 0) {
      const secs = summary.nextCooldownRemainingMs
        ? Math.max(1, Math.ceil(summary.nextCooldownRemainingMs / 1000))
        : Math.ceil(this.defaultCooldownMs / 1000);
      return `All ${summary.enabled} enabled API key(s) are exhausted (429 quota). Next key recovers in ${secs}s. Add another key or wait for cooldown.`;
    }
    if (summary.invalid > 0 && summary.ready === 0) {
      return 'All enabled API keys are invalid. Update or test your keys in Settings.';
    }
    return 'No available Gemini API keys. Check Settings.';
  }

  classifyError(err) {
    const msg = (err && err.message ? err.message : String(err || '')).toLowerCase();
    const code = err && (err.status || err.code);

    if (
      code === 429 ||
      msg.includes('429') ||
      msg.includes('resource_exhausted') ||
      msg.includes('quota') ||
      msg.includes('rate limit') ||
      msg.includes('too many requests')
    ) {
      return 'rate_limit';
    }

    if (
      code === 401 ||
      code === 403 ||
      msg.includes('api_key_invalid') ||
      msg.includes('api key not valid') ||
      msg.includes('invalid api key') ||
      msg.includes('permission_denied') ||
      msg.includes('unauthorized') ||
      msg.includes('unauthenticated')
    ) {
      return 'invalid_key';
    }

    return 'other';
  }

  parseRetryAfterMs(err) {
    const msg = err && err.message ? err.message : String(err || '');
    const secMatch = msg.match(/retry\s*(?:in|after)?\s*(\d+(?:\.\d+)?)\s*s/i);
    if (secMatch) {
      const ms = Math.round(parseFloat(secMatch[1]) * 1000);
      return Math.max(MIN_COOLDOWN_MS, Math.min(MAX_COOLDOWN_MS, ms));
    }
    return this.defaultCooldownMs;
  }

  async testKey(id) {
    const key = this.keys.find((k) => k.id === id);
    if (!key) return { ok: false, error: 'Key not found.' };

    const prevStatus = key.status;
    key.status = 'testing';
    this._emitChange();

    const started = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
        method: 'GET',
        headers: { 'x-goog-api-key': key.apiKey },
        signal: controller.signal
      });
      const latencyMs = Date.now() - started;

      if (res.ok) {
        key.status = key.enabled ? 'ready' : 'disabled';
        key.cooldownUntil = null;
        key.lastError = '';
        this.save();
        this._syncCooldownWatcher();
        this._emitChange();
        return { ok: true, id: key.id, status: key.status, latencyMs, message: `Connected (${latencyMs}ms)` };
      }

      let bodyText = '';
      try {
        bodyText = await res.text();
      } catch (_) {}

      const errObj = { status: res.status, message: bodyText || res.statusText };
      const kind = this.classifyError(errObj);

      if (kind === 'rate_limit') {
        const cooldownMs = this.parseRetryAfterMs(errObj);
        this.markExhausted(key.id, { cooldownMs, reason: `HTTP ${res.status} RESOURCE_EXHAUSTED` });
        return { ok: false, id: key.id, status: 'exhausted', latencyMs, message: '429 Quota exhausted (cooldown started)' };
      }

      if (kind === 'invalid_key' || res.status === 400) {
        this.markInvalid(key.id, `HTTP ${res.status}: Invalid API key`);
        return { ok: false, id: key.id, status: 'invalid', latencyMs, message: `Invalid key (HTTP ${res.status})` };
      }

      key.status = prevStatus === 'testing' ? (key.enabled ? 'ready' : 'disabled') : prevStatus;
      key.lastError = `HTTP ${res.status}`;
      this.save();
      this._emitChange();
      return { ok: false, id: key.id, status: key.status, latencyMs, message: `HTTP ${res.status}: ${res.statusText}` };
    } catch (err) {
      key.status = prevStatus === 'testing' ? (key.enabled ? 'ready' : 'disabled') : prevStatus;
      key.lastError = err.name === 'AbortError' ? 'Connection timed out' : err.message;
      this.save();
      this._emitChange();
      return {
        ok: false,
        id: key.id,
        status: key.status,
        message: err.name === 'AbortError' ? 'Connection timed out (10s)' : err.message
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async testAllKeys() {
    const targets = this.keys.filter((k) => k.enabled);
    if (targets.length === 0) {
      return { ok: false, results: [], message: 'No enabled keys to test.' };
    }
    const results = await Promise.all(targets.map((k) => this.testKey(k.id)));
    const passed = results.filter((r) => r.ok).length;
    return {
      ok: passed > 0,
      passed,
      total: results.length,
      results
    };
  }
}

module.exports = { ApiKeyManager, MIN_SLOTS, MAX_SLOTS, DEFAULT_COOLDOWN_MS };
