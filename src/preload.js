(() => {
  'use strict';

  const hui = globalThis.__HUI__;
  if (!hui || hui.isLoginPage()) return;
  if (!hui.readStore('enabled', true)) return;

  const root = document.documentElement;
  const settings = hui.getSettings();

  hui.applyTheme(true, settings);
  root.classList.add('hui-loading');
  if (!hui.isHomePage()) root.classList.add('hui-inner');

  // Safety net in case Moodle never exposes expected DOM containers
  setTimeout(() => {
    if (!root.dataset.huiMounted) root.classList.remove('hui-loading');
  }, 2500);
})();
