(() => {
  'use strict';

  const hui = globalThis.__HUI__;
  if (!hui || document.getElementById('hui-toggle') || hui.isLoginPage()) return;

  const {
    VERSION,
    DEFAULTS,
    readStore,
    saveStore,
    getSettings,
    applyTheme,
    clearPreload,
    isHomePage
  } = hui;

  const root = document.documentElement;
  const path = location.pathname;
  const home = isHomePage();

  // --- Helpers ---

  const cleanText = (text) => (text || '').replace(/\s+/g, ' ').trim();

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function btn(text, onClick, className = '') {
    const b = el('button', className, text);
    b.type = 'button';
    b.onclick = onClick;
    return b;
  }

  function link(text, href, className = '') {
    const a = el('a', className, text);
    a.href = href;
    return a;
  }

  function onBodyReady(cb) {
    if (document.body) {
      cb();
      return;
    }
    let done = false;
    const finish = () => {
      if (done || !document.body) return;
      done = true;
      observer.disconnect();
      cb();
    };
    const observer = new MutationObserver(finish);
    observer.observe(root, { childList: true });
    document.addEventListener('DOMContentLoaded', finish, { once: true });
  }

  function onDomReady(cb) {
    if (document.readyState !== 'loading') {
      cb();
    } else {
      document.addEventListener('DOMContentLoaded', cb, { once: true });
    }
  }

  // --- SVG Icon Factory (cached templates for fast cloning) ---

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICON_PATHS = {
    dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    courses: 'M4 4h16v16H4z M9 4v16',
    favorites: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
    tasks: 'M6 3h12v18H6z M9 8h6 M9 12h6 M9 16h4',
    calendar: 'M3 6h18v15H3z M3 10h18 M7 3v6 M17 3v6',
    grades: 'M5 20v-6 M12 20V4 M19 20V9',
    files: 'M3 6h7l2 2h9v12H3z',
    notes: 'M5 3h14v18H5z M9 7h6 M9 11h6 M9 15h4',
    settings: 'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
    original: 'M7 17 17 7 M7 7h10v10',
    profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21v-2a8 8 0 0 1 16 0v2',
    search: 'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14 M15 15l6 6',
    upload: 'M6 3h8l4 4v14H6z M14 3v5h5 M12 17v-6 M9 14l3-3 3 3',
    resource: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
    web: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M3 12h18 M12 3c-5 5-5 13 0 18 M12 3c5 5 5 13 0 18',
    done: 'M5 12l4 4 10-10',
    chevron: 'm9 6 6 6-6 6'
  };
  const iconTemplates = new Map();

  function icon(id) {
    const key = ICON_PATHS[id] ? id : 'courses';
    let tmpl = iconTemplates.get(key);
    if (!tmpl) {
      tmpl = document.createElementNS(SVG_NS, 'svg');
      for (const [attr, val] of Object.entries({
        viewBox: '0 0 24 24',
        width: '20',
        height: '20',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '1.6',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true'
      })) {
        tmpl.setAttribute(attr, val);
      }
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', ICON_PATHS[key]);
      tmpl.append(p);
      iconTemplates.set(key, tmpl);
    }
    return tmpl.cloneNode(true);
  }

  // --- State ---

  let enabled = Boolean(readStore('enabled', true));
  let settings = getSettings();

  function readArraySet(key, legacyKey) {
    let val = readStore(key, null);
    if (val === null && legacyKey) {
      try {
        val = JSON.parse(localStorage.getItem(legacyKey) || '[]');
      } catch {
        val = [];
      }
    }
    return new Set(Array.isArray(val) ? val : []);
  }

  const favorites = readArraySet('favorites', 'hui-favorites-v2');
  const completed = readArraySet('completedCourses');

  function toggleComplete(id) {
    if (completed.has(id)) completed.delete(id);
    else completed.add(id);
    saveStore('completedCourses', [...completed]);
  }

  let courses = new Map();
  let view = 'courses';
  let generation = 0;
  let scanPromise = null;

  function loadTaskCache() {
    const cached = readStore('taskCache', null);
    if (cached && typeof cached === 'object' && Array.isArray(cached.list) && typeof cached.time === 'string') {
      return cached;
    }
    return null;
  }

  let taskCache = loadTaskCache();

  const defaultMeta = { logoSrc: '', uniTitle: 'РГПУ им. А. И. Герцена', profileUrl: '' };
  let siteMeta = (() => {
    const m = readStore('siteMeta', null);
    return m && typeof m === 'object' ? { ...defaultMeta, ...m } : { ...defaultMeta };
  })();

  function readSiteMeta(doc) {
    const logoSrc = (doc.querySelector('#logo img, .logo img, .headermain img, header img, .navbar img') || {}).src || '';
    const uniTitle = cleanText(doc.querySelector('.headermain, .site-name, .logo')?.textContent) || defaultMeta.uniTitle;
    const profileUrl = doc.querySelector('.usermenu a[href*="/user/profile.php"], a[href*="/user/profile.php"]')?.href || '';
    return { logoSrc, uniTitle, profileUrl };
  }

  function updateSiteMetaFromDoc(doc) {
    const fresh = readSiteMeta(doc);
    const changed =
      fresh.logoSrc !== siteMeta.logoSrc ||
      fresh.uniTitle !== siteMeta.uniTitle ||
      fresh.profileUrl !== siteMeta.profileUrl;
    if (changed) {
      siteMeta = fresh;
      saveStore('siteMeta', siteMeta);
    }
    return changed;
  }

  const ROUTES = [
    ['dashboard', 'Главная'],
    ['courses', 'Мои курсы'],
    ['favorites', 'Избранное'],
    ['tasks', 'Задания'],
    ['calendar', 'Календарь', '/calendar/view.php'],
    ['grades', 'Оценки', '/grade/report/overview/index.php'],
    ['files', 'Личные файлы', '/user/files.php'],
    ['notes', 'Заметки'],
    ['settings', 'Оформление']
  ];

  // --- Shared UI Chrome ---

  let toggleBtn = null;

  function playTransition(mode = 'enter') {
    for (const old of document.querySelectorAll('.hui-transition')) old.remove();
    const overlay = el('div', 'hui-transition ' + mode);
    const card = el('div', 'hui-transition-card');
    const mark = el('div', 'hui-transition-mark');
    if (siteMeta.logoSrc) {
      const img = el('img');
      img.src = siteMeta.logoSrc;
      img.alt = '';
      mark.append(img);
    } else {
      mark.textContent = 'h.';
    }
    const text = el('div', 'hui-transition-text');
    text.append(el('strong', '', 'herzen.ui'), el('small', '', 'learning workspace'));
    card.append(mark, text);
    overlay.append(card);
    document.body.append(overlay);
    requestAnimationFrame(() => overlay.classList.add('show'));
    setTimeout(() => {
      overlay.classList.remove('show');
      setTimeout(() => overlay.remove(), 500);
    }, 700);
  }

  function apply() {
    applyTheme(enabled, settings);
    if (toggleBtn) {
      toggleBtn.textContent = enabled ? '◐ herzen.ui' : '○ herzen.ui';
      toggleBtn.setAttribute('aria-pressed', String(enabled));
    }
  }

  function ensureToggle() {
    if (toggleBtn) return toggleBtn;
    toggleBtn = btn(
      '',
      () => {
        const next = !enabled;
        if (next && settings.animations && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          playTransition('enter');
        }
        enabled = next;
        saveStore('enabled', enabled);
        apply();
      },
      'hui-floating-toggle'
    );
    toggleBtn.id = 'hui-toggle';
    document.body.append(toggleBtn);
    apply();
    return toggleBtn;
  }

  function buildBrand(compact = false) {
    const wrap = el('a', 'hui-brand-wrap');
    wrap.href = '/my/#hui-dashboard';
    wrap.title = 'На домашнюю страницу';
    const mark = el('div', 'hui-brand-mark');
    if (siteMeta.logoSrc) {
      const img = el('img');
      img.src = siteMeta.logoSrc;
      img.alt = 'Логотип';
      mark.append(img);
    } else {
      mark.textContent = 'h.';
    }
    const copy = el('div', 'hui-brand-copy');
    copy.append(
      el('div', 'hui-brand', 'herzen.ui'),
      el('small', '', 'LEARNING WORKSPACE / ' + VERSION),
      el('span', 'hui-brand-uni', siteMeta.uniTitle)
    );
    wrap.append(mark, copy);
    if (compact) wrap.classList.add('compact');
    return wrap;
  }

  function originalButton() {
    return btn(
      '↗  Оригинальный Moodle',
      () => {
        enabled = false;
        saveStore('enabled', false);
        apply();
      },
      'hui-original-btn'
    );
  }

  function navItem(anchor, id, label) {
    anchor.classList.add('hui-nav-item');
    anchor.replaceChildren(icon(id), el('span', '', label));
    return anchor;
  }

  function fillSide(sideEl, active) {
    sideEl.replaceChildren(buildBrand(), el('div', 'hui-nav-caption', 'WORKSPACE'));
    for (const [id, label, url] of ROUTES) {
      const a = navItem(link('', url || '/my/#hui-' + id), id, label);
      if (id === active) {
        a.classList.add('active');
        a.setAttribute('aria-current', 'page');
      }
      sideEl.append(a);
    }
    sideEl.append(el('div', 'hui-nav-caption', 'MOODLE'), navItem(originalButton(), 'original', 'Оригинальный Moodle'));
    if (siteMeta.profileUrl) {
      sideEl.append(navItem(link('', siteMeta.profileUrl), 'profile', 'Профиль'));
    }
  }

  // --- Course Extraction & Network Fetching ---

  function extractCourses(doc) {
    const map = new Map();
    for (const a of doc.querySelectorAll('.block_navigation a[href], .drawer a[href], .block_myoverview a[href]')) {
      try {
        const u = new URL(a.getAttribute('href'), location.origin);
        const id = u.searchParams.get('id');
        if (u.origin !== location.origin || u.pathname !== '/course/view.php' || !id) continue;
        const name = cleanText(a.title || a.textContent);
        if (name && !map.has(id)) map.set(id, { id, name, url: u.href });
      } catch {
        // Ignore malformed links
      }
    }
    return map;
  }

  function coursesEqual(a, b) {
    if (a.size !== b.size) return false;
    for (const [id, item] of a) {
      const other = b.get(id);
      if (!other || other.name !== item.name || other.url !== item.url) return false;
    }
    return true;
  }

  async function fetchDocument(url) {
    const u = new URL(url, location.origin);
    if (u.origin !== location.origin) throw Error('Внешняя ссылка');
    const res = await fetch(u, { credentials: 'same-origin', signal: AbortSignal.timeout(20000) });
    if (!res.ok || new URL(res.url).pathname.startsWith('/login/')) throw Error('Нет доступа');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    if (doc.querySelector('form#login, form[action*="/login/index.php"] input[type=password]')) {
      throw Error('Требуется вход');
    }
    return doc;
  }

  // --- Inner Page Enhancement ---

  const MOD_TYPE_RE = /\/mod\/([^/?#]+)/;

  function decorateActivity(row) {
    const a = [...row.querySelectorAll('a[href*="/mod/"]')].find(
      (x) => x.querySelector('.instancename') || x.matches('.aalink') || x.closest('.activityinstance')
    );
    if (!a) return;

    const match = MOD_TYPE_RE.exec(a.getAttribute('href') || '');
    const type = match ? match[1] : '';
    const isUpload = type === 'assign' || type === 'assignment' || type === 'workshop';

    if (!a.classList.contains('hui-resource-link')) {
      const mark = el('span', 'hui-resource-icon ' + (isUpload ? 'hui-upload-icon' : 'hui-open-icon'));
      mark.append(icon(isUpload ? 'upload' : type === 'folder' ? 'files' : type === 'url' ? 'web' : 'resource'));
      a.prepend(mark);
      a.classList.add('hui-resource-link');
    }

    // Legacy themes place their icon outside the activity link or inline as an img.
    for (const old of row.querySelectorAll(
      '.activityiconcontainer,.modicon,img.activityicon,.activity-icon,.activityicon,.activityinstance > img,.aalink > img'
    )) {
      if (!old.contains(a) && !old.closest('.hui-resource-icon')) {
        old.classList.add('hui-legacy-icon');
      }
    }
    row.classList.add('hui-decorated');
  }

  function updateSectionArrowState(section, toggleEl) {
    const parent = toggleEl.closest('[aria-expanded]');
    const state = parent?.getAttribute('aria-expanded');
    const collapsed =
      state === 'false' ||
      ((state === null || state === undefined) &&
        (/\b(collapsed|closed)\b/.test(toggleEl.className + ' ' + section.className) ||
          section.querySelector('.content > ul.section')?.hidden === true));
    toggleEl.classList.toggle('hui-arrow-closed', Boolean(collapsed));
  }

  function decorateSection(section) {
    const heading = section.querySelector('.sectionname,.section-title,.section-title-text,.sectionhead,h3,h2');
    if (heading) heading.classList.add('hui-section-heading-native');

    const control = [
      ...section.querySelectorAll('.toggle,.section-toggler,.section-toggle,[data-toggle="collapse"],[aria-expanded]')
    ].find(
      (t) =>
        !t.closest('li.activity') &&
        (t.matches('a,button,[role=button]') || t.hasAttribute('onclick') || t.hasAttribute('data-toggle'))
    );
    if (control) control.classList.add('hui-section-control');

    // Legacy themes may put the arrow on a non-button span inside the clickable heading.
    for (const t of section.querySelectorAll('.toggle,.section-toggler,.section-toggle,.hui-section-control')) {
      if (
        t.closest('li.activity') ||
        t.closest('li.section') !== section ||
        t.querySelector('h2,h3,h4,.sectionname,.section-title') ||
        t.textContent.replace(/[\s▾▸▼▶▴▿⌄⌃]/g, '').trim()
      ) {
        continue;
      }
      if (t.querySelector('.toggle,.section-toggler,.section-toggle')) continue;
      t.classList.add('hui-arrow-box');
      updateSectionArrowState(section, t);
    }
  }

  function buildBreadcrumb(native) {
    let trail = native.querySelector('.hui-breadcrumb');
    if (!trail) {
      const breadcrumb = document.querySelector('.breadcrumb, .breadcrumb-nav');
      trail = el('nav', 'hui-breadcrumb');
      trail.setAttribute('aria-label', 'Путь навигации');
      trail.append(link('Главная', '/my/#hui-dashboard'), icon('chevron'), link('Мои курсы', '/my/#hui-courses'));

      if (breadcrumb) {
        for (const a of breadcrumb.querySelectorAll('a[href]')) {
          try {
            const u = new URL(a.href, location.href);
            const name = cleanText(a.title || a.textContent);
            if (!name || u.origin !== location.origin || ['/', '/my/', '/my', '/course/index.php'].includes(u.pathname)) {
              continue;
            }
            trail.append(icon('chevron'), link(name, u.href));
          } catch {
            // Ignore malformed breadcrumb URLs
          }
        }
      }
      native.prepend(trail);
    }

    if (!trail.querySelector('.hui-crumb-current')) {
      const breadcrumb = document.querySelector('.breadcrumb, .breadcrumb-nav');
      const last = breadcrumb?.querySelector('li:last-child');
      const title = cleanText(last?.textContent || native.querySelector('h2,h1')?.textContent || '');
      if (title && title !== trail.lastElementChild?.textContent) {
        trail.append(icon('chevron'), el('span', 'hui-crumb-current', title));
      }
    }
  }

  function enhanceNative(native) {
    const decoratePending = () => {
      for (const row of native.querySelectorAll('.course-content li.activity:not(.hui-decorated)')) {
        decorateActivity(row);
      }
      for (const section of native.querySelectorAll('.course-content li.section')) {
        decorateSection(section);
      }
    };

    decoratePending();

    let scheduled = false;
    let needsFullScan = false;
    const dirtySections = new Set();

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes') {
          const sec = m.target.closest?.('li.section');
          if (sec) dirtySections.add(sec);
          continue;
        }
        if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.classList.contains('hui-breadcrumb') || node.classList.contains('hui-resource-icon')) continue;
            needsFullScan = true;
            break;
          }
        }
      }

      if (!needsFullScan && dirtySections.size === 0) return;
      if (scheduled) return;

      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        if (needsFullScan) {
          needsFullScan = false;
          dirtySections.clear();
          decoratePending();
        } else if (dirtySections.size > 0) {
          for (const sec of dirtySections) {
            if (sec.isConnected) decorateSection(sec);
          }
          dirtySections.clear();
        }
      });
    });

    observer.observe(native, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-expanded', 'hidden']
    });
  }

  function populateInnerSidebarExtras(panel, native) {
    // Remove previous dynamic extras if re-populating on DOMContentLoaded
    for (const node of panel.querySelectorAll('.hui-dynamic-extra')) node.remove();

    const crumbs = [...document.querySelectorAll('.breadcrumb a, .breadcrumb-nav a')];
    const course = crumbs.find((a) => a.href.includes('/course/view.php'));
    if (course) {
      const label = el('div', 'hui-course-label hui-dynamic-extra', 'ТЕКУЩИЙ КУРС');
      const title = cleanText(course.textContent);
      const current = link(title, course.href, 'hui-current-course hui-dynamic-extra');
      current.title = title;
      panel.append(label, current);
    }

    if (path === '/course/view.php') {
      const sections = [...native.querySelectorAll('.course-content li.section')];
      if (sections.length) {
        panel.append(el('div', 'hui-course-label hui-dynamic-extra', 'РАЗДЕЛЫ'));
        for (const [i, s] of sections.entries()) {
          const h = s.querySelector('.sectionname,.section-title,h3,h2');
          if (!h) continue;
          if (!s.id) s.id = 'hui-section-' + i;
          panel.append(link(cleanText(h.textContent), '#' + s.id, 'hui-section-link hui-dynamic-extra'));
        }
      }
    }

    const nav = document.querySelector('.block_navigation');
    if (nav) {
      const gradesLink = [...nav.querySelectorAll('a[href]')].find((a) => /\/grade\/report\//.test(a.href));
      if (gradesLink) {
        panel.append(link('▥  Оценки курса', gradesLink.href, 'hui-dynamic-extra'));
      }
    }
  }

  function initInnerPage() {
    let mounted = false;

    const mount = (native) => {
      if (mounted) return;
      mounted = true;

      ensureToggle();

      const active = path.startsWith('/grade/')
        ? 'grades'
        : path.startsWith('/calendar/')
          ? 'calendar'
          : path.startsWith('/user/files')
            ? 'files'
            : 'courses';

      const panel = el('aside', 'hui-course-side');
      fillSide(panel, active);

      const bar = el('div', 'hui-course-bar');
      const left = el('div', 'hui-course-bar-left');
      left.append(buildBrand(true), link('⌂ Домой', '/my/', 'hui-bar-home'));
      const right = el('div', 'hui-course-bar-right');
      const pageTitle = el('span', 'hui-bar-page-title', document.title.split(':')[0].trim() || 'Личный кабинет');
      right.append(pageTitle);
      bar.append(left, right);

      document.body.append(panel, bar);
      root.classList.add('hui-inner');
      if (path === '/course/view.php') root.classList.add('hui-course-view');

      buildBreadcrumb(native);
      enhanceNative(native);

      root.classList.remove('hui-loading');
      root.dataset.huiMounted = '1';

      onDomReady(() => {
        if (updateSiteMetaFromDoc(document)) {
          fillSide(panel, active);
          const barBrand = left.querySelector('.hui-brand-wrap');
          if (barBrand) barBrand.replaceWith(buildBrand(true));
        }
        pageTitle.textContent = document.title.split(':')[0].trim() || 'Личный кабинет';
        buildBreadcrumb(native);
        populateInnerSidebarExtras(panel, native);
      });
    };

    const existingNative = document.querySelector('#region-main');
    if (existingNative) {
      mount(existingNative);
      return;
    }

    const observer = new MutationObserver(() => {
      const native = document.querySelector('#region-main');
      if (native) {
        observer.disconnect();
        mount(native);
      }
    });
    observer.observe(root, { childList: true, subtree: true });

    onDomReady(() => {
      observer.disconnect();
      const native = document.querySelector('#region-main');
      if (native) {
        mount(native);
      } else if (!mounted) {
        clearPreload();
      }
    });
  }

  // --- Home Workspace (Dashboard, Courses, Favorites, Tasks, Notes, Settings) ---

  const workspace = el('div', 'hui-workspace');
  const side = el('aside', 'hui-side');
  const content = el('main', 'hui-content');
  workspace.append(side, content);

  function header(title, desc) {
    content.replaceChildren();
    const top = el('div', 'hui-topline');
    const topLeft = el('div', 'hui-topline-left');
    topLeft.append(el('span', '', 'HERZEN / WORKSPACE'), el('small', '', 'Удобный интерфейс для твоего Moodle'));
    const topRight = el('div', 'hui-topline-right');
    topRight.append(link('Домой', '/my/#hui-dashboard', 'hui-pill-link'));
    top.append(topLeft, topRight);
    content.append(top, el('h1', '', title), el('p', '', desc));
  }

  function searchBox(placeholder) {
    const input = el('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    content.append(input);
    return input;
  }

  function courseCardLabel(name) {
    const lowered = name.toLowerCase();
    if (/практик/.test(lowered)) return 'ПРАКТИКА';
    if (/искусствен/.test(lowered)) return 'AI';
    if (/программ/.test(lowered)) return 'ПРОГРАММА';
    return 'КУРС';
  }

  const CARD_COLORS = ['#a8bbf5', '#c6f68d', '#e6bc95', '#d4b8ef'];

  function courseTile(c, { onFavoriteToggle, onCompleteToggle } = {}) {
    const tile = el('article', 'hui-tile');
    tile.style.setProperty('--course-color', CARD_COLORS[(Number(c.id) || 0) % CARD_COLORS.length]);

    const a = link('', c.url);
    const banner = el('div', 'hui-course-banner');
    banner.append(icon('courses'), el('span', '', courseCardLabel(c.name)));
    a.append(banner, el('strong', '', c.name), el('small', 'hui-open', 'Открыть курс ↗'));

    const star = btn(
      '',
      () => {
        if (favorites.has(c.id)) favorites.delete(c.id);
        else favorites.add(c.id);
        saveStore('favorites', [...favorites]);
        star.setAttribute('aria-pressed', String(favorites.has(c.id)));
        onFavoriteToggle?.(tile, c);
      },
      'hui-star'
    );
    star.append(icon('favorites'));
    star.setAttribute('aria-label', 'Избранное: ' + c.name);
    star.setAttribute('aria-pressed', String(favorites.has(c.id)));

    const done = btn(
      '',
      () => {
        toggleComplete(c.id);
        const isDone = completed.has(c.id);
        done.setAttribute('aria-pressed', String(isDone));
        done.lastChild.textContent = isDone ? 'Пройден · вернуть' : 'Отметить пройденным';
        tile.classList.toggle('hui-completed', isDone);
        onCompleteToggle?.(tile, c);
      },
      'hui-complete'
    );
    const isCompleted = completed.has(c.id);
    done.append(icon('done'), el('span', '', isCompleted ? 'Пройден · вернуть' : 'Отметить пройденным'));
    done.setAttribute('aria-pressed', String(isCompleted));
    tile.classList.toggle('hui-completed', isCompleted);

    tile.append(a, star, done);
    return tile;
  }

  // --- Assignment Scanning ---

  function assignmentStatus(doc) {
    let rows = [...doc.querySelectorAll('.submissionstatustable tr, .submissionstatus tr')];
    if (!rows.length) {
      rows = [...doc.querySelectorAll('#region-main table tr')];
    }
    let status = '';
    let due = '';
    for (const r of rows) {
      const cells = r.querySelectorAll('th,td');
      if (cells.length < 2) continue;
      const k = cells[0].textContent.trim().toLowerCase();
      const v = cleanText(cells[1].textContent);
      if (/статус.*(ответ|отправ|сдач)|submission status/.test(k)) status = v;
      if (/срок сдачи|срок выполнения|последний срок|due date/.test(k)) due = v;
    }
    let kind = 'unknown';
    if (/не (отправ|предостав|сдан)|нет (ответ|попыт)|no (submission|attempt)|not submitted|черновик|draft/i.test(status)) {
      kind = 'pending';
    } else if (/отправлен|предоставлен|submitted|сдано/i.test(status)) {
      kind = 'submitted';
    }
    return { status, due, kind };
  }

  async function pool(items, concurrency, fn) {
    let index = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (index < items.length) {
        const item = items[index++];
        await fn(item);
      }
    });
    await Promise.all(workers);
  }

  async function scanCourses(progress) {
    const entries = new Map();
    let fail = 0;
    let done = 0;
    const courseList = [...courses.values()];

    await pool(courseList, 5, async (c) => {
      try {
        const doc = await fetchDocument(c.url);
        for (const a of doc.querySelectorAll('#region-main a[href*="/mod/assign/view.php"]')) {
          try {
            const u = new URL(a.getAttribute('href'), location.origin);
            const id = u.searchParams.get('id');
            if (!id || u.origin !== location.origin || entries.has(id)) continue;
            const name = cleanText(a.querySelector('.instancename')?.textContent || a.textContent);
            if (name) entries.set(id, { id, name, url: u.href, course: c.name });
          } catch {
            // Ignore malformed assignment link
          }
        }
      } catch {
        fail++;
      } finally {
        progress(`Курсы: ${++done}/${courseList.length}`);
      }
    });

    const list = [...entries.values()];
    done = 0;
    await pool(list, 5, async (a) => {
      try {
        Object.assign(a, assignmentStatus(await fetchDocument(a.url)));
      } catch {
        a.kind = 'unknown';
        a.status = 'Не удалось прочитать статус';
      } finally {
        progress(`Задания: ${++done}/${list.length}`);
      }
    });

    const result = { list, fail, time: new Date().toLocaleString('ru-RU') };
    saveStore('taskCache', result);
    return result;
  }

  async function triggerScan(buttonEl, msgEl, currentGen, onDone) {
    buttonEl.disabled = true;
    try {
      if (!scanPromise) {
        scanPromise = scanCourses((text) => {
          if (generation === currentGen) msgEl.textContent = text;
        })
          .then((res) => {
            taskCache = res;
            return res;
          })
          .finally(() => {
            scanPromise = null;
          });
      }
      await scanPromise;
      if (generation === currentGen) onDone();
    } catch {
      if (generation === currentGen) msgEl.textContent = 'Ошибка сканирования. Попробуй снова.';
    } finally {
      buttonEl.disabled = false;
    }
  }

  // --- Views ---

  function renderDashboard() {
    header('Привет!', 'Всё, что нужно для учёбы, в одном месте.');
    const current = generation;
    const stats = el('div', 'hui-stats');
    const deadlines = el('div', 'hui-list');

    function statCard(label, value, note) {
      const card = el('div', 'hui-stat');
      card.append(el('span', '', label), el('strong', '', value), el('small', '', note));
      return card;
    }

    function drawStats() {
      let activeCount = 0;
      let doneCount = 0;
      for (const id of courses.keys()) {
        if (completed.has(id)) doneCount++;
        else activeCount++;
      }
      const totalTasks = taskCache ? taskCache.list.length : 0;
      const submittedCount = taskCache ? taskCache.list.filter((a) => a.kind === 'submitted').length : 0;

      stats.replaceChildren(
        statCard('Текущие курсы', String(activeCount), 'Пройдено: ' + doneCount),
        statCard('Задания', taskCache ? String(totalTasks) : '—', taskCache ? 'Найдено при сканировании' : 'Нужно обновить'),
        statCard(
          'Отправлено',
          taskCache && totalTasks ? Math.round((100 * submittedCount) / totalTasks) + '%' : '—',
          'Подтверждённая доля найденных'
        )
      );

      deadlines.replaceChildren();
      if (!taskCache) {
        deadlines.append(el('p', '', 'Обнови задания, чтобы увидеть сроки сдачи.'));
        return;
      }
      const pending = taskCache.list.filter((a) => a.kind === 'pending' && a.due);
      for (const a of pending.slice(0, 8)) {
        const row = el('article', 'hui-item');
        const body = el('div');
        body.append(link(a.name, a.url), el('small', '', a.course));
        row.append(body, el('span', '', a.due));
        deadlines.append(row);
      }
      if (!pending.length) {
        deadlines.append(el('p', '', 'Сроки несданных заданий не найдены. Проверь оригинальный Moodle.'));
      }
      if (taskCache.fail) {
        deadlines.append(el('p', '', `Не удалось прочитать курсов: ${taskCache.fail}.`));
      }
    }

    const grid = el('div', 'hui-newgrid hui-dashboard-grid');
    function drawTopCourses() {
      grid.replaceChildren();
      const topCourses = [...courses.values()]
        .filter((c) => !completed.has(c.id))
        .sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)))
        .slice(0, 3);
      for (const c of topCourses) {
        grid.append(
          courseTile(c, {
            onFavoriteToggle: drawTopCourses,
            onCompleteToggle: () => {
              drawStats();
              drawTopCourses();
            }
          })
        );
      }
    }
    drawTopCourses();

    const heading = el('div', 'hui-section-heading');
    heading.append(el('h2', '', 'Мои курсы'), link('Все курсы ↗', '#hui-courses'));

    const msg = el('p', 'hui-scan-message', taskCache ? 'Последнее обновление: ' + taskCache.time : '');
    const refresh = btn('Обновить задания', () =>
      triggerScan(refresh, msg, current, () => {
        drawStats();
        msg.textContent = 'Данные обновлены: ' + taskCache.time;
      })
    );

    content.append(stats, heading, grid, el('h2', '', 'Сроки несданных заданий'), refresh, msg, deadlines);
    drawStats();
  }

  function renderCourses() {
    const favoritesMode = view === 'favorites';
    header(favoritesMode ? 'Избранное' : 'Мои курсы', `${courses.size} курсов из твоего аккаунта Moodle`);

    const search = searchBox('Поиск по всем курсам…');
    let folders = readStore('courseFolders', []);
    if (!Array.isArray(folders)) folders = [];
    folders = folders.filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string' && Array.isArray(f.courses));
    const persistFolders = () => saveStore('courseFolders', folders);

    let activeFolderId = '';
    let filter = 'active';

    const statusFilter = el('select', 'hui-course-filter');
    statusFilter.setAttribute('aria-label', 'Статус курса');
    for (const [val, label] of [
      ['active', 'Текущие'],
      ['completed', 'Пройденные'],
      ['all', 'Все курсы']
    ]) {
      const o = el('option', '', label);
      o.value = val;
      statusFilter.append(o);
    }

    const toolbar = el('div', 'hui-folder-toolbar');
    const folderGrid = el('div', 'hui-folder-grid');
    const heading = el('h2');
    const grid = el('div', 'hui-newgrid');
    const emptyEl = el('p', 'hui-empty');
    content.append(toolbar, folderGrid, heading, grid, emptyEl);

    let tileEntries = []; // [{ tile, course }]

    function moveCourseToFolder(courseId, folderId) {
      for (const f of folders) {
        f.courses = f.courses.filter((x) => x !== courseId);
      }
      const target = folders.find((f) => f.id === folderId);
      if (target) target.courses.push(courseId);
      persistFolders();
      rebuildView();
    }

    function editFolder(folder) {
      const name = prompt(folder ? 'Новое название папки' : 'Название новой папки', folder ? folder.name : '');
      if (name === null || !name.trim()) return;
      if (folder) {
        folder.name = name.trim().slice(0, 100);
      } else {
        folders.push({ id: crypto.randomUUID(), name: name.trim().slice(0, 100), courses: [] });
      }
      persistFolders();
      rebuildView();
    }

    function updateVisibility() {
      const q = search.value.trim().toLowerCase();
      const currentFolder = folders.find((f) => f.id === activeFolderId);

      if (!favoritesMode) {
        folderGrid.hidden = Boolean(currentFolder || q);
        heading.textContent = q ? 'Результаты поиска' : currentFolder ? currentFolder.name : 'Курсы без папки';
      } else {
        heading.textContent = 'Избранные курсы';
      }

      const assigned = q || favoritesMode ? null : new Set(folders.flatMap((f) => f.courses));
      let visibleCount = 0;

      for (const entry of tileEntries) {
        const c = entry.course;
        const matchesQuery = !q || entry.lowerName.includes(q);
        const matchesStatus =
          filter === 'all' ||
          (filter === 'active' && !completed.has(c.id)) ||
          (filter === 'completed' && completed.has(c.id));

        let matchesScope = true;
        if (favoritesMode) {
          matchesScope = favorites.has(c.id);
        } else if (!q) {
          matchesScope = currentFolder ? currentFolder.courses.includes(c.id) : !assigned.has(c.id);
        }

        const show = matchesQuery && matchesStatus && matchesScope;
        entry.tile.hidden = !show;
        if (show) visibleCount++;
      }

      emptyEl.hidden = visibleCount > 0;
      if (visibleCount === 0) {
        emptyEl.textContent = q
          ? 'Нет подходящих курсов'
          : currentFolder
            ? 'Папка пуста. Выбери её в списке на карточке любого курса.'
            : 'Здесь пока нет курсов';
      }
    }

    function rebuildView() {
      if (activeFolderId && !folders.some((f) => f.id === activeFolderId)) activeFolderId = '';
      toolbar.replaceChildren(statusFilter);
      folderGrid.replaceChildren();
      grid.replaceChildren();
      tileEntries = [];

      const currentFolder = folders.find((f) => f.id === activeFolderId);

      if (!favoritesMode) {
        if (currentFolder) {
          toolbar.append(
            btn('Все папки', () => {
              activeFolderId = '';
              search.value = '';
              rebuildView();
            })
          );
        }
        const addBtn = btn('', () => editFolder(null), 'hui-folder-add');
        addBtn.append(icon('files'), el('span', '', 'Создать папку'));
        toolbar.append(addBtn);

        if (currentFolder) {
          toolbar.append(
            btn('Переименовать', () => editFolder(currentFolder)),
            btn('Удалить папку', () => {
              if (confirm(`Удалить папку «${currentFolder.name}»? Курсы останутся в разделе без папки.`)) {
                folders = folders.filter((f) => f.id !== currentFolder.id);
                activeFolderId = '';
                persistFolders();
                rebuildView();
              }
            })
          );
        }

        if (!currentFolder) {
          for (const f of folders) {
            const card = btn(
              '',
              () => {
                activeFolderId = f.id;
                rebuildView();
              },
              'hui-folder-card'
            );
            const mark = el('span', 'hui-folder-mark');
            mark.append(icon('files'));
            const copy = el('span', 'hui-folder-copy');
            copy.append(el('strong', '', f.name), el('small', '', `${f.courses.filter((id) => courses.has(id)).length} курсов`));
            card.append(mark, copy, el('span', 'hui-folder-arrow', '›'));
            card.ondragover = (e) => {
              if (e.dataTransfer.types.includes('application/x-hui-course')) {
                e.preventDefault();
                card.classList.add('hui-drop');
              }
            };
            card.ondragleave = () => card.classList.remove('hui-drop');
            card.ondrop = (e) => {
              e.preventDefault();
              card.classList.remove('hui-drop');
              const id = e.dataTransfer.getData('application/x-hui-course');
              if (courses.has(id)) moveCourseToFolder(id, f.id);
            };
            folderGrid.append(card);
          }
        }
      }

      const sorted = [...courses.values()].sort(
        (a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || a.name.localeCompare(b.name, 'ru')
      );

      const folderOptions = [['', 'Без папки'], ...folders.map((f) => [f.id, f.name])];
      const courseToFolder = new Map();
      for (const f of folders) {
        for (const cid of f.courses) courseToFolder.set(cid, f.id);
      }

      const frag = document.createDocumentFragment();
      for (const c of sorted) {
        const tile = courseTile(c, {
          onFavoriteToggle: () => {
            if (favoritesMode) updateVisibility();
          },
          onCompleteToggle: () => {
            if (filter !== 'all') updateVisibility();
          }
        });

        if (!favoritesMode) {
          tile.draggable = true;
          tile.ondragstart = (e) => {
            e.dataTransfer.setData('application/x-hui-course', c.id);
            e.dataTransfer.effectAllowed = 'move';
          };
          const controls = el('div', 'hui-folder-controls');
          const select = el('select');
          select.setAttribute('aria-label', 'Папка курса: ' + c.name);
          for (const [id, name] of folderOptions) {
            const o = el('option', '', name);
            o.value = id;
            select.append(o);
          }
          select.value = courseToFolder.get(c.id) || '';
          select.onchange = () => moveCourseToFolder(c.id, select.value);
          controls.append(icon('files'), select);
          tile.append(controls);
        }

        frag.append(tile);
        tileEntries.push({ tile, course: c, lowerName: c.name.toLowerCase() });
      }
      grid.append(frag);
      updateVisibility();
    }

    statusFilter.onchange = () => {
      filter = statusFilter.value;
      updateVisibility();
    };
    search.oninput = updateVisibility;

    rebuildView();
  }

  function renderTasks() {
    header('Задания', 'Список заданий Moodle по доступным курсам. Тесты и другие виды активности пока могут не учитываться.');
    const current = generation;
    const tools = el('div', 'hui-tools');
    const msg = el('p', '', '');
    const list = el('div', 'hui-list');

    const select = el('select');
    for (const [v, s] of [
      ['all', 'Все задания'],
      ['pending', 'Не сдано / черновики'],
      ['submitted', 'Отправлено'],
      ['unknown', 'Статус неизвестен']
    ]) {
      const o = el('option', '', s);
      o.value = v;
      select.append(o);
    }

    const refresh = btn('Сканировать курсы', () => {
      list.replaceChildren();
      triggerScan(refresh, msg, current, draw);
    });
    tools.append(refresh, select);
    content.append(tools, msg, list);

    function draw() {
      list.replaceChildren();
      if (!taskCache) return;
      msg.textContent = `Обновлено: ${taskCache.time}. Найдено: ${taskCache.list.length}. Курсов с ошибкой: ${taskCache.fail}.`;
      const filtered = taskCache.list.filter((a) => select.value === 'all' || a.kind === select.value);
      for (const a of filtered) {
        const row = el('article', 'hui-item');
        const body = el('div');
        body.append(link(a.name, a.url), el('small', '', a.course), el('small', '', a.due ? 'Срок: ' + a.due : 'Срок не найден'));
        row.append(body, el('span', 'hui-status ' + a.kind, a.status || 'Статус неизвестен'));
        list.append(row);
      }
      if (!list.children.length) list.append(el('p', '', 'Нет заданий в этом фильтре.'));
    }

    select.onchange = draw;
    if (taskCache) draw();
    else msg.textContent = 'Нажми «Сканировать курсы», чтобы получить актуальные данные.';
  }

  function renderNotes() {
    header('Заметки', 'Личные записи хранятся только в этом браузере.');
    let notes = readStore('notes', []);
    if (!Array.isArray(notes)) notes = [];
    notes = notes.filter((n) => n && typeof n.text === 'string');

    const area = el('textarea');
    area.placeholder = 'Новая заметка…';
    area.rows = 5;
    const list = el('div', 'hui-list');

    function draw() {
      list.replaceChildren();
      if (!notes.length) {
        list.append(el('p', 'hui-empty', 'Пока нет заметок.'));
        return;
      }
      for (const n of notes) {
        const row = el('article', 'hui-item');
        const t = el('textarea');
        t.value = n.text;
        t.rows = 3;
        let saveTimer = null;
        const persist = () => {
          n.text = t.value;
          saveStore('notes', notes);
        };
        t.oninput = () => {
          clearTimeout(saveTimer);
          saveTimer = setTimeout(persist, 250);
        };
        t.onchange = () => {
          clearTimeout(saveTimer);
          persist();
        };
        row.append(
          t,
          btn('Удалить', () => {
            notes = notes.filter((x) => x.id !== n.id);
            saveStore('notes', notes);
            draw();
          })
        );
        list.append(row);
      }
    }

    content.append(
      area,
      btn('Добавить заметку', () => {
        if (!area.value.trim()) return;
        notes.unshift({ id: Date.now(), text: area.value.trim() });
        saveStore('notes', notes);
        area.value = '';
        draw();
      }),
      list
    );
    draw();
  }

  function renderSettings() {
    header('Оформление', 'Настрой своё учебное пространство. Изменения сохраняются автоматически.');
    const panel = el('div', 'hui-settings');

    function field(label, control) {
      const row = el('label', 'hui-item');
      row.append(el('span', '', label), control);
      panel.append(row);
    }

    function updateSetting(key, value) {
      settings[key] = value;
      saveStore('settings', settings);
      apply();
    }

    const theme = el('select');
    for (const v of ['dark', 'light']) {
      const o = el('option', '', v === 'dark' ? 'Тёмная' : 'Светлая');
      o.value = v;
      theme.append(o);
    }
    theme.value = settings.theme;
    theme.onchange = () => updateSetting('theme', theme.value);
    field('Тема', theme);

    const color = el('input');
    color.type = 'color';
    color.value = settings.accent;
    color.oninput = () => updateSetting('accent', color.value);
    field('Акцент', color);

    const uploadColor = el('input');
    uploadColor.type = 'color';
    uploadColor.value = settings.uploadAccent;
    uploadColor.oninput = () => updateSetting('uploadAccent', uploadColor.value);
    field('Фон значков сдачи заданий', uploadColor);

    const compact = el('input');
    compact.type = 'checkbox';
    compact.checked = settings.compact;
    compact.onchange = () => updateSetting('compact', compact.checked);
    field('Компактный режим', compact);

    for (const [key, label, min, max] of [
      ['radius', 'Скругление карточек', 4, 24],
      ['font', 'Размер текста', 13, 18]
    ]) {
      const box = el('div', 'hui-range');
      const range = el('input');
      const value = el('span', '', String(settings[key]) + ' px');
      range.type = 'range';
      range.min = min;
      range.max = max;
      range.value = settings[key];
      range.oninput = () => {
        updateSetting(key, Number(range.value));
        value.textContent = range.value + ' px';
      };
      box.append(range, value);
      field(label, box);
    }

    const cols = el('select');
    for (const [v, t] of [
      ['auto', 'Автоматически'],
      ['2', '2 колонки'],
      ['3', '3 колонки'],
      ['4', '4 колонки']
    ]) {
      const o = el('option', '', t);
      o.value = v;
      cols.append(o);
    }
    cols.value = settings.columns;
    cols.onchange = () => updateSetting('columns', cols.value);
    field('Сетка курсов', cols);

    for (const [key, label] of [
      ['animations', 'Анимации'],
      ['cardColors', 'Цветные обложки курсов']
    ]) {
      const c = el('input');
      c.type = 'checkbox';
      c.checked = settings[key];
      c.onchange = () => updateSetting(key, c.checked);
      field(label, c);
    }

    const presets = el('div', 'hui-presets');
    for (const c of ['#c6f68d', '#a8bbf5', '#e6bc95', '#d4b8ef', '#f29db2']) {
      const b = btn('', () => {
        updateSetting('accent', c);
        color.value = c;
      });
      b.style.background = c;
      b.setAttribute('aria-label', 'Акцент ' + c);
      presets.append(b);
    }
    field('Готовые акценты', presets);

    panel.append(
      btn('Сбросить оформление', () => {
        settings = { ...DEFAULTS };
        saveStore('settings', settings);
        apply();
        renderSettings();
      })
    );
    content.append(panel);
  }

  function render() {
    generation++;
    view = location.hash.replace('#hui-', '') || 'dashboard';
    if (!['dashboard', 'courses', 'favorites', 'tasks', 'notes', 'settings'].includes(view)) {
      view = 'courses';
    }
    fillSide(side, view);
    if (view === 'dashboard') renderDashboard();
    else if (view === 'tasks') renderTasks();
    else if (view === 'notes') renderNotes();
    else if (view === 'settings') renderSettings();
    else renderCourses();
  }

  function initHomePage() {
    const cachedList = readStore('coursesCache', null);
    if (Array.isArray(cachedList)) {
      for (const item of cachedList) {
        if (item && item.id && item.name && item.url) {
          courses.set(String(item.id), item);
        }
      }
    }

    document.body.append(workspace);
    ensureToggle();
    root.classList.add('hui-ready');
    window.addEventListener('hashchange', render);

    if (courses.size > 0) {
      render();
    } else {
      view = location.hash.replace('#hui-', '') || 'dashboard';
      fillSide(side, view);
      header('Привет!', 'Загружаем список курсов из Moodle…');
    }

    root.classList.remove('hui-loading');
    root.dataset.huiMounted = '1';

    let earlySynced = courses.size > 0;
    let streamObserver = null;

    if (!earlySynced) {
      streamObserver = new MutationObserver(() => {
        const found = extractCourses(document);
        if (found.size > 0) {
          courses = found;
          earlySynced = true;
          streamObserver.disconnect();
          streamObserver = null;
          saveStore('coursesCache', [...courses.values()]);
          render();
        }
      });
      streamObserver.observe(document.body, { childList: true, subtree: true });
    }

    onDomReady(() => {
      if (streamObserver) {
        streamObserver.disconnect();
        streamObserver = null;
      }

      if (document.querySelector('form#login, form[action*="/login/index.php"] input[type=password]')) {
        workspace.remove();
        if (toggleBtn) {
          toggleBtn.remove();
          toggleBtn = null;
        }
        saveStore('coursesCache', []);
        clearPreload();
        return;
      }

      const metaChanged = updateSiteMetaFromDoc(document);
      const fresh = extractCourses(document);

      if (!fresh.size) {
        if (!courses.size) {
          workspace.remove();
          if (toggleBtn) {
            toggleBtn.remove();
            toggleBtn = null;
          }
          clearPreload();
        }
        return;
      }

      const listChanged = !coursesEqual(courses, fresh);
      if (listChanged) {
        courses = fresh;
        saveStore('coursesCache', [...courses.values()]);
      }

      if (listChanged || !earlySynced) {
        // Avoid discarding unsaved form input if the user is already editing notes/settings
        if (view !== 'notes' && view !== 'settings') {
          render();
        } else if (metaChanged) {
          fillSide(side, view);
        }
      } else if (metaChanged) {
        fillSide(side, view);
      }
    });
  }

  // --- Bootstrap ---

  onBodyReady(() => {
    if (home) initHomePage();
    else initInnerPage();
  });
})();
