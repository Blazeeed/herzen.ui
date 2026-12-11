(() => {
  'use strict';

  const hui = globalThis.__HUI__;
  const parser = globalThis.__HUI_PARSER__;
  if (!hui || !parser) return;
  const pageKind = parser.getPageKind(location.pathname);
  if (pageKind === 'login') return;
  if (!hui.readStore('enabled', true)) return;

  const root = document.documentElement;
  const settings = hui.getSettings();

  hui.applyTheme(true, settings);
  root.classList.add('hui-loading');
  if (pageKind !== 'home') root.classList.add('hui-inner');

  // Safety net in case Moodle never exposes expected DOM containers
  setTimeout(() => {
    if (!root.dataset.huiMounted) root.classList.remove('hui-loading');
  }, 2500);
})();
