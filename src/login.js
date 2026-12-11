(() => {
  'use strict';

  const hui = globalThis.__HUI__;
  if (!hui || location.pathname !== '/login/index.php' || !hui.readStore('enabled', true)) return;

  const root = document.documentElement;
  const settings = hui.getSettings();
  root.classList.add('hui-loading');
  hui.applyTheme(true, settings);

  const GUIDE_LOGIN_WAIT_MS = 4000;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function attachGuideLogin(form) {
    if (form.dataset.huiGuideBound) return;
    form.dataset.huiGuideBound = '1';

    let pendingGuideLogin = false;
    let allowNativeSubmit = false;

    form.addEventListener('submit', (event) => {
      if (allowNativeSubmit) return;
      if (pendingGuideLogin) {
        event.preventDefault();
        return;
      }

      const username = form.querySelector('input[name="username"]')?.value?.trim() || '';
      const password = form.querySelector('input[name="password"]')?.value || '';
      if (!username || !password) return;

      event.preventDefault();
      pendingGuideLogin = true;

      const submitter = event.submitter?.form === form ? event.submitter : null;
      const submitButton = submitter || form.querySelector('button[type="submit"], input[type="submit"]');
      submitButton?.setAttribute('aria-busy', 'true');

      let settled = false;
      let timer = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingGuideLogin = false;
        submitButton?.removeAttribute('aria-busy');
        allowNativeSubmit = true;
        try {
          if (typeof form.requestSubmit === 'function') {
            form.requestSubmit(submitter && !submitter.disabled ? submitter : undefined);
            return;
          }
        } catch {
          // Fall back to direct prototype submit if requestSubmit rejects.
        } finally {
          allowNativeSubmit = false;
        }
        HTMLFormElement.prototype.submit.call(form);
      };

      timer = setTimeout(finish, GUIDE_LOGIN_WAIT_MS);
      Promise.resolve()
        .then(() => chrome.runtime.sendMessage({ type: 'hui:guide-login', username, password }))
        .catch(() => null)
        .finally(finish);
    });
  }

  function styleLogin() {
    const region = document.getElementById('region-main');
    if (!region) return;
    const form = region.querySelector('form#login');
    const logoutForm = region.querySelector('form[action*="/login/logout.php"]');
    const logoutUrl = logoutForm && new URL(logoutForm.action, location.href);
    const confirmation = logoutUrl?.origin === location.origin && logoutUrl.pathname === '/login/logout.php'
      ? logoutForm.closest('#notice, [role="alertdialog"], .confirmation-dialog, .modal-in-page, .generalbox')
      : null;
    if (!form && !region.contains(confirmation)) return;
    if (form && new URL(form.action, location.href).origin !== location.origin) return;

    const activeField = (form || confirmation).contains(document.activeElement) ? document.activeElement : null;
    const english = /^en(?:-|$)/i.test(root.lang);
    const shell = element('main', 'hui-login-shell');
    const card = element('section', 'hui-login-card');
    const brand = element('div', 'hui-login-brand');
    const mark = element('span', 'hui-brand-mark', 'h.');
    mark.setAttribute('aria-hidden', 'true');
    brand.append(mark, element('span', 'hui-brand', 'herzen.ui'));
    const titleText = form
      ? (english ? 'Sign in to Moodle' : 'Вход в Moodle')
      : (english ? 'You are already signed in' : 'Вы уже вошли в Moodle');
    const title = element('h1', '', titleText);
    title.id = 'hui-login-title';
    card.setAttribute('aria-labelledby', title.id);
    card.append(brand, title);

    if (form) {
      const alerts = [...region.querySelectorAll('.loginerrors, .loginerror, .alert-danger, [role="alert"]')]
        .filter((item) => !form.contains(item) && !item.contains(form));
      for (const alert of alerts) {
        if (!alerts.some((parent) => parent !== alert && parent.contains(alert))) card.append(alert);
      }

      form.classList.add('hui-login-form');
      attachGuideLogin(form);
      card.append(form);
      const recovery = region.querySelector('a[href*="/login/forgot_password.php"]');
      if (recovery) {
        recovery.classList.add('hui-login-recovery');
        card.append(recovery);
      }
    } else {
      confirmation.classList.add('hui-login-confirmation');
      confirmation.setAttribute('aria-labelledby', title.id);
      logoutForm.classList.add('hui-login-logout');
      card.append(confirmation);
    }
    shell.append(card);
    document.body.append(shell);

    root.classList.add('hui-login');
    activeField?.focus({ preventScroll: true });
  }

  function finishLogin() {
    try {
      styleLogin();
    } finally {
      if (!root.classList.contains('hui-login')) hui.applyTheme(false, settings);
      root.classList.remove('hui-loading');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', finishLogin, { once: true });
  } else {
    finishLogin();
  }
})();
