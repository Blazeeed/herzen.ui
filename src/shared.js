(() => {
  'use strict';

  const STORAGE_PREFIX = 'hui:';
  const DEFAULTS = {
    theme: 'dark',
    accent: '#c6f68d',
    compact: false,
    radius: 12,
    font: 15,
    columns: 'auto',
    animations: true,
    cardColors: true,
    uploadAccent: '#e9a95c'
  };

  const HEX_RE = /^#[0-9a-f]{6}$/i;

  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + key);
      if (raw === null) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function saveStore(key, value) {
    try {
      localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    } catch {
      // Ignore storage quota / private mode errors
    }
  }

  function sanitizeHex(hex, fallback) {
    return typeof hex === 'string' && HEX_RE.test(hex) ? hex : fallback;
  }

  function clamp(value, min, max, fallback) {
    const num = Number(value);
    return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : fallback;
  }

  function contrastInk(hex) {
    const valid = sanitizeHex(hex, DEFAULTS.accent);
    const rgb = valid
      .slice(1)
      .match(/../g)
      .map((part) => {
        const c = parseInt(part, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    return luminance > 0.179 ? '#111111' : '#ffffff';
  }

  function getSettings() {
    const stored = readStore('settings', {});
    return stored && typeof stored === 'object' && !Array.isArray(stored)
      ? { ...DEFAULTS, ...stored }
      : { ...DEFAULTS };
  }

  function applyTheme(enabled, settings) {
    const root = document.documentElement;
    const accent = sanitizeHex(settings.accent, DEFAULTS.accent);
    const uploadAccent = sanitizeHex(settings.uploadAccent, DEFAULTS.uploadAccent);
    const columns = ['2', '3', '4'].includes(settings.columns)
      ? `repeat(${settings.columns}, minmax(0, 1fr))`
      : 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))';

    root.classList.toggle('hui', enabled);
    root.classList.toggle('hui-light', enabled && settings.theme === 'light');
    root.classList.toggle('hui-compact', enabled && Boolean(settings.compact));
    root.classList.toggle('hui-no-motion', !settings.animations);
    root.classList.toggle('hui-no-colors', !settings.cardColors);

    root.style.setProperty('--hui-user-accent', accent);
    root.style.setProperty('--hui-upload-accent', uploadAccent);
    root.style.setProperty('--hui-button-ink', contrastInk(accent));
    root.style.setProperty('--hui-radius', clamp(settings.radius, 4, 24, DEFAULTS.radius) + 'px');
    root.style.setProperty('--hui-font', clamp(settings.font, 13, 18, DEFAULTS.font) + 'px');
    root.style.setProperty('--hui-columns', columns);
  }

  function clearPreload() {
    const root = document.documentElement;
    root.classList.remove(
      'hui',
      'hui-light',
      'hui-compact',
      'hui-no-motion',
      'hui-no-colors',
      'hui-inner',
      'hui-ready',
      'hui-loading'
    );
    root.dataset.huiMounted = '1';
  }

  function isLoginPage() {
    return location.pathname.startsWith('/login/');
  }

  function isHomePage() {
    return /^\/my\/?$/.test(location.pathname);
  }

  globalThis.__HUI__ = {
    VERSION: '1.0',
    DEFAULTS,
    readStore,
    saveStore,
    getSettings,
    applyTheme,
    clearPreload,
    isLoginPage,
    isHomePage
  };
})();
