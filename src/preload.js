(() => {
  'use strict';
  if (location.pathname.startsWith('/login/')) return;
  const read = (k, f) => { try { return JSON.parse(localStorage.getItem('hui:' + k)) ?? f; } catch { return f; } };
  if (!read('enabled', true)) return;

  const defaults = { theme: 'dark', accent: '#c6f68d', compact: false, radius: 12, font: 15, columns: 'auto', animations: true, cardColors: true, uploadAccent: '#e9a95c' };
  const settings = { ...defaults, ...read('settings', {}) };
  const contrastInk = (hex) => {
    const rgb = (/^#[0-9a-f]{6}$/i.test(hex) ? hex : defaults.accent).slice(1).match(/../g).map(x => parseInt(x, 16) / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2] > .179 ? '#111111' : '#ffffff';
  };

  const root = document.documentElement;
  root.classList.add('hui', 'hui-loading');
  if (settings.theme === 'light') root.classList.add('hui-light');
  if (settings.compact) root.classList.add('hui-compact');
  if (!settings.animations) root.classList.add('hui-no-motion');
  if (!settings.cardColors) root.classList.add('hui-no-colors');
  if (!/^\/my\/?$/.test(location.pathname)) root.classList.add('hui-inner');

  root.style.setProperty('--hui-user-accent', /^#[0-9a-f]{6}$/i.test(settings.accent) ? settings.accent : defaults.accent);
  root.style.setProperty('--hui-upload-accent', /^#[0-9a-f]{6}$/i.test(settings.uploadAccent) ? settings.uploadAccent : defaults.uploadAccent);
  root.style.setProperty('--hui-button-ink', contrastInk(settings.accent));
  root.style.setProperty('--hui-radius', Math.max(4, Math.min(24, Number(settings.radius) || 12)) + 'px');
  root.style.setProperty('--hui-font', Math.max(13, Math.min(18, Number(settings.font) || 15)) + 'px');
  root.style.setProperty('--hui-columns', ['2', '3', '4'].includes(settings.columns) ? `repeat(${settings.columns},minmax(0,1fr))` : 'repeat(auto-fit,minmax(min(100%,260px),1fr))');

  setTimeout(() => {
    if (!root.dataset.huiMounted) root.classList.remove('hui-loading');
  }, 3500);
})();
