(() => {
  'use strict';

  const hui = globalThis.__HUI__;
  const parser = globalThis.__HUI_PARSER__;
  const schedule = globalThis.__HUI_SCHEDULE__;
  if (!hui || !parser || document.getElementById('hui-toggle')) return;
  const pageKind = parser.getPageKind(location.pathname);
  if (pageKind === 'login') return;

  const {
    VERSION,
    DEFAULTS,
    readStore,
    saveStore,
    getSettings,
    applyTheme,
    clearPreload
  } = hui;

  const root = document.documentElement;

  // --- Helpers ---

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
    schedule: 'M4 6h16v14H4z M8 4v4 M16 4v4 M4 10h16 M8 14h2 M14 14h2 M8 17h2',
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
  let taskTimingRequest = null;
  let activeTaskTiming = null;
  let refreshCourseView = null;
  const taskTimingCache = new Map();
  const TASK_TIMING_MAX_AGE_MS = 3 * 60 * 1000;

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

  function updateSiteMetaFromDoc(doc) {
    const fresh = parser.readSiteMeta(doc);
    fresh.uniTitle ||= defaultMeta.uniTitle;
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
    ['schedule', 'Расписание'],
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

  function coursesEqual(a, b) {
    if (a.size !== b.size) return false;
    for (const [id, item] of a) {
      const other = b.get(id);
      if (!other || other.name !== item.name || other.url !== item.url) return false;
    }
    return true;
  }

  // --- Inner Page Enhancement ---

  function decorateActivity(row) {
    const activity = parser.inspectActivity(row);
    if (!activity) return;
    const { link: a, type, isUpload, legacyIcons } = activity;

    if (!a.classList.contains('hui-resource-link')) {
      const mark = el('span', 'hui-resource-icon ' + (isUpload ? 'hui-upload-icon' : 'hui-open-icon'));
      mark.append(icon(isUpload ? 'upload' : type === 'folder' ? 'files' : type === 'url' ? 'web' : 'resource'));
      a.prepend(mark);
      a.classList.add('hui-resource-link');
    }

    for (const old of legacyIcons) {
      if (!old.closest('.hui-resource-icon')) old.classList.add('hui-legacy-icon');
    }
    row.classList.add('hui-decorated');
  }

  function decorateSection(section) {
    const { heading, control, arrows } = parser.inspectSection(section);
    if (heading) heading.classList.add('hui-section-heading-native');
    if (control) control.classList.add('hui-section-control');

    for (const { element, collapsed } of arrows) {
      element.classList.add('hui-arrow-box');
      element.classList.toggle('hui-arrow-closed', collapsed);
    }
  }

  function buildBreadcrumb(native) {
    const { trail: crumbs, currentTitle } = parser.parseBreadcrumbs(document, native, location.href);
    let trail = native.querySelector('.hui-breadcrumb');
    if (!trail) {
      trail = el('nav', 'hui-breadcrumb');
      trail.setAttribute('aria-label', 'Путь навигации');
      trail.append(link('Главная', '/my/#hui-dashboard'), icon('chevron'), link('Мои курсы', '/my/#hui-courses'));

      for (const crumb of crumbs) {
        trail.append(icon('chevron'), link(crumb.name, crumb.url));
      }
      native.prepend(trail);
    }

    if (!trail.querySelector('.hui-crumb-current') && currentTitle && currentTitle !== trail.lastElementChild?.textContent) {
      trail.append(icon('chevron'), el('span', 'hui-crumb-current', currentTitle));
    }
  }

  function enhanceNative(native) {
    const decoratePending = () => {
      for (const row of parser.findActivities(native)) {
        if (!row.classList.contains('hui-decorated')) decorateActivity(row);
      }
      for (const section of parser.findSections(native)) {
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
          const sec = parser.findSectionFromTarget(m.target);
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

    const course = parser.readCurrentCourse(document);
    if (course) {
      const label = el('div', 'hui-course-label hui-dynamic-extra', 'ТЕКУЩИЙ КУРС');
      const current = link(course.name, course.url, 'hui-current-course hui-dynamic-extra');
      current.title = course.name;
      panel.append(label, current);
    }

    if (pageKind === 'course') {
      const sections = parser.findSections(native);
      if (sections.length) {
        panel.append(el('div', 'hui-course-label hui-dynamic-extra', 'РАЗДЕЛЫ'));
        for (const [index, section] of [...sections].entries()) {
          const title = parser.readSectionTitle(section);
          if (title === null) continue;
          if (!section.id) section.id = 'hui-section-' + index;
          panel.append(link(title, '#' + section.id, 'hui-section-link hui-dynamic-extra'));
        }
      }
    }

    const gradesUrl = parser.readCourseGradesUrl(document);
    if (gradesUrl) panel.append(link('▥  Оценки курса', gradesUrl, 'hui-dynamic-extra'));
  }

  function initInnerPage() {
    let mounted = false;

    const mount = (native) => {
      if (mounted) return;
      mounted = true;

      ensureToggle();

      const active = ['grades', 'calendar', 'files'].includes(pageKind) ? pageKind : 'courses';

      const panel = el('aside', 'hui-course-side');
      fillSide(panel, active);

      const bar = el('div', 'hui-course-bar');
      const left = el('div', 'hui-course-bar-left');
      left.append(buildBrand(true), link('⌂ Домой', '/my/', 'hui-bar-home'));
      const right = el('div', 'hui-course-bar-right');
      const pageTitle = el('span', 'hui-bar-page-title', parser.readPageTitle(document) || 'Личный кабинет');
      right.append(pageTitle);
      bar.append(left, right);

      document.body.append(panel, bar);
      root.classList.add('hui-inner');
      if (pageKind === 'course') root.classList.add('hui-course-view');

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
        pageTitle.textContent = parser.readPageTitle(document) || 'Личный кабинет';
        buildBreadcrumb(native);
        populateInnerSidebarExtras(panel, native);
      });
    };

    const existingNative = parser.getMainContainer(document);
    if (existingNative) {
      mount(existingNative);
      return;
    }

    const observer = new MutationObserver(() => {
      const native = parser.getMainContainer(document);
      if (native) {
        observer.disconnect();
        mount(native);
      }
    });
    observer.observe(root, { childList: true, subtree: true });

    onDomReady(() => {
      observer.disconnect();
      const native = parser.getMainContainer(document);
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
    content.append(top, el('h1', '', title));
    if (desc) content.append(el('p', '', desc));
  }

  function courseCardLabel(name) {
    const lowered = name.toLowerCase();
    if (/практик/.test(lowered)) return 'ПРАКТИКА';
    if (/искусствен/.test(lowered)) return 'AI';
    if (/программ/.test(lowered)) return 'ПРОГРАММА';
    return 'КУРС';
  }

  const CARD_COLORS = ['#a8bbf5', '#c6f68d', '#e6bc95', '#d4b8ef'];

  function courseIdsByName() {
    const byName = new Map();
    for (const course of courses.values()) {
      byName.set(course.name, byName.has(course.name) ? null : course.id);
    }
    return byName;
  }

  function courseAssignmentProgress() {
    const progress = new Map();
    if (!taskCache) return progress;

    const byName = courseIdsByName();
    const emptyProgress = () => ({ total: 0, submitted: 0, unknown: false, next: null, dueAt: null });
    const scanned = Array.isArray(taskCache.scannedCourseIds) ? taskCache.scannedCourseIds : [];
    for (const id of scanned) progress.set(id, emptyProgress());

    for (const task of taskCache.list) {
      const id = task?.courseId ?? byName.get(task?.course);
      if (!courses.has(id)) continue;
      if (!progress.has(id)) progress.set(id, emptyProgress());
      const summary = progress.get(id);
      summary.total++;
      if (task.kind === 'submitted') {
        summary.submitted++;
      } else if (task.kind === 'pending') {
        const dueAt = task.dueAt ?? parser.parseAssignmentDeadline(task.due);
        if (!summary.next || (dueAt ?? Infinity) < (summary.dueAt ?? Infinity) ||
            (dueAt === null && !summary.next.due && task.due)) {
          summary.next = task;
          summary.dueAt = dueAt;
        }
      } else {
        summary.unknown = true;
      }
    }
    return progress;
  }

  function orderCourseCards(list, progress) {
    function priority(course) {
      if (!courses.has(course.id)) return 4;
      const summary = progress.get(course.id);
      if (summary?.next) return summary.dueAt === null ? 1 : 0;
      return !summary || summary.unknown ? 2 : 3;
    }

    return list.sort((a, b) => priority(a) - priority(b) ||
      (progress.get(a.id)?.dueAt ?? Infinity) - (progress.get(b.id)?.dueAt ?? Infinity) ||
      Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || a.name.localeCompare(b.name, 'ru'));
  }

  function renderCourseProgress(progress) {
    const section = el('div', 'hui-course-progress');
    if (!progress?.total) {
      section.append(el('small', '', progress ? 'Заданий нет' : 'Задания ещё не проверены'));
      return section;
    }

    section.append(el('small', '', `Сдано ${progress.submitted} из ${progress.total}`));
    if (progress.next) {
      const overdue = progress.dueAt !== null && progress.dueAt < Date.now();
      const label = overdue ? 'Просроченное задание' : progress.dueAt !== null ? 'Ближайшее задание' : 'Несданное задание';
      const next = link(progress.next.name, progress.next.url, 'hui-course-next-task');
      const date = /^[-–—]+$/.test(progress.next.due) ? '' : progress.next.due;
      const deadline = date || (progress.dueAt === null ? '' : new Date(progress.dueAt).toLocaleString('ru-RU'));
      const due = deadline ? 'Срок сдачи · ' + deadline : 'Срок не указан';
      section.append(el('small', '', label), next,
        el('span', `hui-task-chip ${overdue ? 'hui-task-unavailable' : 'hui-task-deadline'}`, due));
    } else if (progress.unknown) {
      section.append(el('small', '', 'Статус части заданий не подтверждён'));
    }
    return section;
  }

  function courseTile(c, { onFavoriteToggle, onCompleteToggle, enrolled = true, highlightEnrollment = false, progress } = {}) {
    const tile = el('article', 'hui-tile');
    const needsEnrollment = highlightEnrollment && !enrolled;
    if (needsEnrollment) tile.classList.add('hui-course-not-enrolled');
    else tile.style.setProperty('--course-color', CARD_COLORS[(Number(c.id) || 0) % CARD_COLORS.length]);

    const a = link('', c.url);
    const banner = el('div', 'hui-course-banner');
    banner.append(icon('courses'), el('span', '', needsEnrollment ? 'Нет записи в Moodle' : courseCardLabel(c.name)));
    a.append(banner, el('strong', '', c.name), el('small', 'hui-open', 'Открыть курс ↗'));
    tile.append(a);
    if (!enrolled) return tile;
    if (progress !== undefined) {
      tile.classList.add('hui-tile-with-progress');
      tile.append(renderCourseProgress(progress));
    }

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

    tile.append(star, done);
    return tile;
  }

  // --- Assignment Scanning ---

  async function triggerScan(buttonEl, msgEl, currentGen, onDone) {
    buttonEl.disabled = true;
    try {
      if (!scanPromise) {
        scanPromise = Promise.resolve(taskTimingRequest).then(() => parser.scanAssignments(courses.values(), location.href, {
          previous: taskCache?.list,
          onProgress: ({ phase, done, total, found }) => {
            if (generation === currentGen) {
              msgEl.textContent = phase === 'courses'
                ? `Курсы: ${done}/${total}`
                : `Уточняем статусы: ${done}/${total}. Всего найдено: ${found}.`;
            }
          }
        }))
          .then((result) => {
            if (result.retryAt) return result.retryAt;
            taskCache = { list: result.list, fail: result.fail, scannedCourseIds: result.scannedCourseIds, time: new Date().toLocaleString('ru-RU') };
            saveStore('taskCache', taskCache);
            refreshCourseView?.();
          })
          .finally(() => {
            scanPromise = null;
          });
      }
      const retryAt = await scanPromise;
      if (generation === currentGen) {
        if (retryAt) {
          const retryTime = new Date(retryAt).toLocaleTimeString('ru-RU');
          msgEl.textContent = `Moodle временно ограничил запросы. Повтори после ${retryTime}.`;
        } else {
          onDone?.();
        }
      }
    } catch {
      if (generation === currentGen) msgEl.textContent = 'Ошибка сканирования. Попробуй снова.';
    } finally {
      buttonEl.disabled = false;
      activeTaskTiming?.resume();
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
    header(favoritesMode ? 'Избранное' : 'Мои курсы', '');
    const own = el('section', 'hui-own-courses');
    own.id = 'hui-own-courses';
    const guide = favoritesMode ? null : createGuideCourses();
    const sources = new Map();
    const scanTools = el('div', 'hui-course-scan');
    const scanStatus = el('p', 'hui-scan-message');
    scanStatus.setAttribute('role', 'status');
    const current = generation;

    function updateScanStatus() {
      scanStatus.textContent = taskCache
        ? `Задания обновлены ${taskCache.time}${taskCache.fail ? ` · Ошибок чтения курсов: ${taskCache.fail}` : ''}`
        : 'Обнови задания, чтобы увидеть сроки и прогресс по курсам.';
    }

    if (guide) {
      guide.panel.id = 'hui-guide-courses';
      const navigation = el('div', 'hui-course-sources');
      navigation.setAttribute('role', 'group');
      navigation.setAttribute('aria-label', 'Разделы курсов');
      for (const [id, symbol, title, description] of [
        ['own', 'courses', 'Все мои курсы', 'Курсы из твоего аккаунта Moodle'],
        ['personal', 'schedule', 'Курсы из моего расписания', 'Курсы твоей группы, в том числе без записи в Moodle'],
        ['catalog', 'search', 'Все курсы из справочника', 'Каталог Moodle с категориями и поиском']
      ]) {
        const button = btn('', () => selectSource(id), 'hui-folder-card hui-course-source');
        const mark = el('span', 'hui-folder-mark');
        mark.append(icon(symbol));
        const copy = el('span', 'hui-folder-copy');
        const label = el('strong', '', title);
        const detail = el('small', '', description);
        label.id = `hui-course-source-${id}`;
        detail.id = `hui-course-source-${id}-description`;
        copy.append(label, detail);
        button.append(mark, copy);
        button.setAttribute('aria-labelledby', label.id);
        button.setAttribute('aria-describedby', detail.id);
        button.setAttribute('aria-controls', id === 'own' ? own.id : guide.panel.id);
        button.setAttribute('aria-pressed', String(id === 'own'));
        sources.set(id, button);
        navigation.append(button);
      }
      const scan = btn('Обновить задания', () => triggerScan(scan, scanStatus, current, updateScanStatus));
      scanTools.append(scan, scanStatus);
      updateScanStatus();
      content.append(navigation, scanTools);
    }
    content.append(own);
    if (guide) content.append(guide.panel);
    const favoriteSummary = favoritesMode ? el('p', '', `${courses.size} курсов из твоего аккаунта Moodle`) : null;
    if (favoriteSummary) own.append(favoriteSummary);

    const search = el('input');
    search.type = 'search';
    search.placeholder = favoritesMode ? 'Поиск по всем курсам…' : 'Поиск по моим курсам…';
    search.setAttribute('aria-label', search.placeholder);
    own.append(search);
    let folders = readStore('courseFolders', []);
    if (!Array.isArray(folders)) folders = [];
    folders = folders.filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string' && Array.isArray(f.courses));
    const persistFolders = () => saveStore('courseFolders', folders);

    let activeFolderId = '';
    let filter = favoritesMode ? 'active' : 'all';
    let source = 'own';
    let courseFolders = [];

    const statusFilter = favoritesMode ? el('select', 'hui-course-filter') : el('div', 'hui-course-status');
    statusFilter.setAttribute('aria-label', 'Фильтр курсов');
    if (favoritesMode) {
      for (const [value, label] of [['active', 'Текущие'], ['completed', 'Пройденные'], ['all', 'Все курсы']]) {
        const option = el('option', '', label);
        option.value = value;
        statusFilter.append(option);
      }
      statusFilter.onchange = () => {
        filter = statusFilter.value;
        updateVisibility();
      };
    } else {
      statusFilter.setAttribute('role', 'group');
      for (const [value, label] of [['all', 'Все'], ['active', 'Текущие'], ['completed', 'Пройденные']]) {
        const button = btn(label, () => {
          filter = value;
          statusFilter.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
          button.setAttribute('aria-pressed', 'true');
          updateVisibility();
        });
        button.setAttribute('aria-pressed', String(filter === value));
        statusFilter.append(button);
      }
    }

    const toolbar = el('div', 'hui-folder-toolbar');
    const folderGrid = el('div', 'hui-folder-grid');
    const heading = el('h2');
    const grid = el('div', 'hui-newgrid');
    const emptyEl = el('p', 'hui-empty');
    own.append(toolbar, folderGrid, heading, grid, emptyEl);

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

    function closeFolder() {
      activeFolderId = '';
      search.value = '';
      rebuildView();
    }

    function updateVisibility() {
      const q = search.value.trim().toLowerCase();
      const currentFolder = courseFolders.find((f) => f.id === activeFolderId);

      if (!favoritesMode) {
        folderGrid.hidden = Boolean(currentFolder || q || !courseFolders.length);
        heading.textContent = q ? 'Результаты поиска' : currentFolder?.name || 'Курсы';
      } else {
        heading.textContent = 'Избранные курсы';
      }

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
        } else if (currentFolder && !q) {
          matchesScope = currentFolder.courses.includes(c.id);
        }

        const show = matchesQuery && matchesStatus && matchesScope;
        entry.tile.hidden = !show;
        if (show) visibleCount++;
      }

      emptyEl.hidden = visibleCount > 0;
      if (visibleCount === 0) {
        const folderHasCourses = currentFolder?.courses.some((id) => courses.has(id));
        emptyEl.textContent = q || (filter !== 'all' && folderHasCourses)
          ? 'Нет подходящих курсов'
          : currentFolder
            ? 'В этой папке пока нет курсов.'
            : 'Здесь пока нет курсов';
      }
    }

    function rebuildView() {
      courseFolders = folders;
      if (!favoritesMode && folders.length) {
        const assigned = new Set(folders.flatMap((folder) => folder.courses));
        const unfiled = [...courses.keys()].filter((id) => !assigned.has(id));
        courseFolders = [...folders, { id: null, name: 'Без папки', courses: unfiled }];
      }
      const currentFolder = courseFolders.find((f) => f.id === activeFolderId);
      if (!currentFolder) activeFolderId = '';
      toolbar.replaceChildren(statusFilter);
      folderGrid.replaceChildren();
      grid.replaceChildren();
      tileEntries = [];

      if (!favoritesMode) {
        if (currentFolder) {
          toolbar.append(btn('Ко всем курсам', closeFolder));
        }
        const addBtn = btn('', () => editFolder(null), 'hui-folder-add');
        addBtn.append(icon('files'), el('span', '', 'Создать папку'));
        toolbar.append(addBtn);

        if (currentFolder?.id) {
          toolbar.append(
            btn('Переименовать', () => editFolder(currentFolder)),
            btn('Удалить папку', () => {
              if (confirm(`Удалить папку «${currentFolder.name}»? Курсы останутся в списке твоих курсов.`)) {
                folders = folders.filter((f) => f.id !== currentFolder.id);
                activeFolderId = '';
                persistFolders();
                rebuildView();
              }
            })
          );
        }

        if (!currentFolder) {
          for (const f of courseFolders) {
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

      const sorted = [...courses.values()];
      const progress = favoritesMode ? null : courseAssignmentProgress();
      if (progress) orderCourseCards(sorted, progress);
      else sorted.sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || a.name.localeCompare(b.name, 'ru'));

      const folderOptions = [['', 'Без папки'], ...folders.map((f) => [f.id, f.name])];
      const courseToFolder = new Map();
      for (const f of folders) {
        for (const cid of f.courses) courseToFolder.set(cid, f.id);
      }

      const frag = document.createDocumentFragment();
      for (const c of sorted) {
        const tile = courseTile(c, {
          progress: progress ? progress.get(c.id) ?? null : undefined,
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

    function selectSource(next) {
      if (next === source) {
        if (next === 'own' && activeFolderId !== '') closeFolder();
        return;
      }
      source = next;
      for (const [id, button] of sources) button.setAttribute('aria-pressed', String(id === source));
      own.hidden = source !== 'own';
      guide.panel.hidden = !own.hidden;
      scanTools.hidden = source === 'catalog';
      if (own.hidden) guide.show(source);
      else {
        guide.hide();
        rebuildView();
      }
    }
    search.oninput = updateVisibility;

    refreshCourseView = () => {
      if (favoriteSummary) favoriteSummary.textContent = `${courses.size} курсов из твоего аккаунта Moodle`;
      else updateScanStatus();
      if (own.hidden) guide.refresh();
      else rebuildView();
    };
    rebuildView();
  }

  function createGuideSignIn(onSubmit) {
    const form = el('form', 'hui-schedule-controls hui-schedule-login');
    form.method = 'post';
    form.hidden = true;
    const usernameLabel = el('label', '', 'Логин');
    const username = el('input');
    username.autocomplete = 'username';
    username.required = true;
    usernameLabel.append(username);
    const passwordLabel = el('label', '', 'Пароль');
    const password = el('input');
    password.type = 'password';
    password.autocomplete = 'current-password';
    password.required = true;
    passwordLabel.append(password);
    const submit = el('button', '', 'Войти в справочник');
    submit.type = 'submit';
    form.append(usernameLabel, passwordLabel, submit);
    form.onsubmit = (event) => {
      event.preventDefault();
      if (form.hidden || submit.disabled) return;
      const login = username.value.trim();
      if (!login) {
        username.setCustomValidity('Введи логин.');
        username.reportValidity();
        return;
      }
      const credentials = { username: login, password: password.value };
      password.value = '';
      onSubmit(credentials);
    };
    username.oninput = () => username.setCustomValidity('');
    return { form, submit, password };
  }

  function createGuideCourses() {
    const panel = el('section', 'hui-guide-courses');
    panel.hidden = true;
    const catalogRoot = new URL('/course/index.php', location.origin);
    const catalog = el('div');
    const searchForm = el('form', 'hui-schedule-controls');
    const query = el('input');
    query.type = 'search';
    query.placeholder = 'Поиск по каталогу Moodle…';
    query.setAttribute('aria-label', 'Поиск по каталогу Moodle');
    const searchButton = el('button', '', 'Найти');
    searchButton.type = 'submit';
    const rootButton = btn('Все категории', () => {
      query.value = '';
      openCatalog(catalogRoot);
    });
    searchForm.append(query, searchButton, rootButton);
    const categories = el('div', 'hui-folder-toolbar');
    const pages = el('nav', 'hui-folder-toolbar');
    pages.setAttribute('aria-label', 'Страницы каталога');
    catalog.append(searchForm, categories);
    const message = el('p', 'hui-schedule-message');
    message.setAttribute('role', 'status');
    const retry = btn('Повторить', () => {});
    retry.hidden = true;
    const personalSearch = el('input');
    personalSearch.type = 'search';
    personalSearch.hidden = true;
    personalSearch.placeholder = 'Поиск по курсам из расписания…';
    personalSearch.setAttribute('aria-label', 'Поиск по курсам из расписания');
    const { form: signIn, submit: signInButton, password } = createGuideSignIn(openPersonal);
    const grid = el('div', 'hui-newgrid');
    const empty = el('p', 'hui-empty');
    empty.hidden = true;
    panel.append(catalog, personalSearch, message, signIn, retry, grid, empty, pages);

    const current = generation;
    const catalogCache = new Map();
    let catalogUrl = catalogRoot;
    let requestId = 0;
    let data = null;
    let mode = '';

    function reset() {
      const request = ++requestId;
      data = null;
      grid.replaceChildren();
      categories.replaceChildren();
      pages.replaceChildren();
      categories.hidden = true;
      pages.hidden = true;
      empty.hidden = true;
      retry.hidden = true;
      return () => request === requestId && current === generation;
    }

    function refresh() {
      if (!data) return;
      const personalMode = mode === 'personal';
      const searchText = personalMode ? personalSearch.value.trim().toLowerCase() : '';
      const matches = [...data.courses.values()].filter((course) => course.name.toLowerCase().includes(searchText));
      const progress = personalMode ? courseAssignmentProgress() : null;
      if (progress) orderCourseCards(matches, progress);
      const tiles = matches.map((course) => {
        const enrolledCourse = courses.get(course.id);
        return courseTile(enrolledCourse || course, {
          enrolled: Boolean(enrolledCourse),
          highlightEnrollment: personalMode,
          progress: progress ? progress.get(course.id) ?? null : undefined
        });
      });
      grid.replaceChildren(...tiles);
      const hasCategories = mode === 'catalog' && data.categories.length > 0;
      empty.hidden = tiles.length > 0 || hasCategories;
      empty.textContent = mode === 'personal' && !searchText
        ? 'В твоём расписании не найдено ссылок на курсы Moodle.'
        : 'Подходящих курсов нет.';
    }

    function showError(text, onRetry) {
      message.textContent = text;
      retry.onclick = onRetry;
      retry.hidden = false;
    }

    async function openCatalog(url) {
      catalogUrl = url;
      const isCurrent = reset();
      rootButton.hidden = url.href === catalogRoot.href;
      message.textContent = 'Загружаем каталог Moodle…';
      try {
        let page = catalogCache.get(url.href);
        if (!page) {
          page = await parser.loadCourseCatalog(url, location.origin);
          catalogCache.set(url.href, page);
        }
        if (!isCurrent()) return;
        data = page;
        categories.replaceChildren(...page.categories.map((item) => btn(item.name, () => openCatalog(item.url))));
        pages.replaceChildren(...page.pages.map((item) => btn(item.name, () => openCatalog(item.url))));
        categories.hidden = !page.categories.length;
        pages.hidden = !page.pages.length;
        message.textContent = '';
        refresh();
      } catch {
        if (isCurrent()) showError('Не удалось загрузить каталог Moodle.', () => openCatalog(url));
      }
    }

    async function openPersonal(credentials) {
      const isCurrent = reset();
      signInButton.disabled = true;
      personalSearch.hidden = true;
      message.textContent = credentials ? 'Входим в справочник…' : 'Ищем курсы в твоём расписании…';
      try {
        if (credentials) {
          const signedIn = await schedule.loginGuide(credentials);
          if (!isCurrent()) return;
          if (!signedIn) {
            message.textContent = 'Не удалось войти в справочник. Проверь логин и пароль.';
            return;
          }
          message.textContent = 'Ищем курсы в твоём расписании…';
        }
        const result = await schedule.loadPersonalCourses();
        if (!isCurrent()) return;
        signIn.hidden = !result.loginRequired;
        if (result.loginRequired) {
          message.textContent = 'Войди в справочник, чтобы загрузить курсы из своего расписания.';
          return;
        }
        if (!result.groupId) {
          message.textContent = 'Справочник не нашёл твою группу.';
          return;
        }
        data = result;
        personalSearch.hidden = result.courses.size === 0;
        message.textContent = '';
        if (result.failedViews) showError('Часть расписания не загрузилась. Список курсов может быть неполным.', () => openPersonal());
        refresh();
      } catch {
        if (isCurrent()) showError('Не удалось загрузить курсы из твоего расписания.', () => openPersonal());
      } finally {
        if (isCurrent()) signInButton.disabled = false;
      }
    }

    searchForm.onsubmit = (event) => {
      event.preventDefault();
      const searchText = query.value.trim();
      const url = searchText ? new URL('/course/search.php', location.origin) : catalogRoot;
      if (searchText) url.searchParams.set('search', searchText);
      openCatalog(url);
    };
    personalSearch.oninput = refresh;

    function hide() {
      requestId++;
      signIn.hidden = true;
      password.value = '';
    }

    function show(nextMode) {
      hide();
      mode = nextMode;
      catalog.hidden = mode !== 'catalog';
      personalSearch.hidden = true;
      if (mode === 'catalog') {
        openCatalog(catalogUrl);
      } else {
        openPersonal();
      }
    }

    return { panel, show, hide, refresh };
  }

  function renderTasks() {
    header('Задания', 'Задания из курсов, на которые ты записан в Moodle. Тесты и другие виды активности могут не учитываться.');
    const current = generation;
    const tools = el('div', 'hui-tools hui-task-filters');
    const msg = el('p', '', '');
    const list = el('div', 'hui-list');

    const sourceFilter = el('select');
    sourceFilter.setAttribute('aria-label', 'Источник курсов');
    sourceFilter.append(new Option('Все мои курсы', 'all'), new Option('Из расписания в справочнике', 'guide'));
    const courseFilter = el('select');
    courseFilter.setAttribute('aria-label', 'Курс');
    const select = el('select');
    select.setAttribute('aria-label', 'Статус задания');
    const guideTools = el('div');
    guideTools.hidden = true;
    const guideMessage = el('p', 'hui-schedule-message');
    guideMessage.setAttribute('role', 'status');
    const retryGuide = btn('Повторить загрузку расписания', () => loadGuideCourses());
    retryGuide.hidden = true;
    const { form: signIn, submit: signInButton, password } = createGuideSignIn(loadGuideCourses);
    guideTools.append(guideMessage, signIn, retryGuide);

    let guideCourses = null;
    let guideRequest = 0;
    let selectedCourseId = '';
    let idsByName = new Map();
    const statusReadError = 'Не удалось прочитать статус';
    const visibleTimings = new Map();
    let loadedTimings = new WeakSet();
    const timingObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const panel = entry.target.querySelector('.hui-task-timing');
        if (entry.isIntersecting) visibleTimings.set(panel, panel.dataset.assignmentUrl);
        else visibleTimings.delete(panel);
      }
      loadVisibleTiming();
    });
    activeTaskTiming = { disconnect: () => timingObserver.disconnect(), resume: loadVisibleTiming };

    function renderTiming(panel, due, timing) {
      panel.replaceChildren();
      if (timing?.opens) panel.append(el('span', 'hui-task-chip', 'Открыто с: ' + timing.opens));
      if (timing?.due || due) panel.append(el('span', 'hui-task-chip hui-task-deadline', 'Срок сдачи: ' + (timing?.due || due)));
      if (timing?.closes) panel.append(el('span', 'hui-task-chip hui-task-cutoff', 'Приём до: ' + timing.closes));
      if (!timing) return;

      panel.append(timing.canSubmit
        ? el('span', 'hui-task-chip hui-task-available', 'Сдача доступна')
        : el('span', 'hui-task-chip hui-task-unavailable', 'Сдача недоступна'));
      if (timing.notice.text) {
        const tone = timing.notice.overdue ? 'hui-task-unavailable' : 'hui-task-deadline';
        panel.append(el('span', 'hui-task-chip ' + tone, timing.notice.text));
      }
      const cutoffRemaining = timing.closesAt ? timing.closesAt - Date.now() : 0;
      if (cutoffRemaining > 0 && timing.canSubmit) {
        const minutes = Math.ceil(cutoffRemaining / 60000);
        const days = Math.floor(minutes / 1440);
        const hours = Math.floor(minutes / 60) % 24;
        const duration = days ? `${days} дн. ${hours} ч.` : hours ? `${hours} ч. ${minutes % 60} мин.` : `${minutes} мин.`;
        panel.append(el('span', 'hui-task-chip hui-task-cutoff', 'До закрытия: ' + duration));
      }
    }

    function readCachedTiming(url) {
      const cached = taskTimingCache.get(url);
      return cached && Date.now() - cached.checkedAt < TASK_TIMING_MAX_AGE_MS ? cached.timing : null;
    }

    function loadVisibleTiming() {
      if (generation !== current || scanPromise || taskTimingRequest) return;
      for (const [panel, url] of visibleTimings) {
        if (loadedTimings.has(panel) || !panel.isConnected) continue;
        loadedTimings.add(panel);
        const cached = readCachedTiming(url);
        if (cached) {
          renderTiming(panel, panel.dataset.due, cached);
          continue;
        }
        taskTimingRequest = parser.loadAssignmentTiming(url, location.href)
          .then((timing) => {
            taskTimingCache.set(url, { timing, checkedAt: Date.now() });
            if (generation === current && panel.isConnected) renderTiming(panel, panel.dataset.due, timing);
          })
          .catch(() => {
            if (generation === current && panel.isConnected) {
              panel.append(el('small', '', 'Не удалось уточнить доступность'));
            }
          })
          .finally(() => {
            taskTimingRequest = null;
            activeTaskTiming?.resume();
          });
        break;
      }
    }

    function taskStatus(task) {
      return task.statusReadFailed || task.status === statusReadError ? '' : task.status || '';
    }

    function assignmentCourseId(task) {
      return task.courseId ?? idsByName.get(task.course);
    }

    function enrolledTasks() {
      return (taskCache?.list || []).filter((task) => task && courses.has(assignmentCourseId(task)));
    }

    function updateCourseFilter() {
      const fromGuide = sourceFilter.value === 'guide';
      const choices = [...courses.values()]
        .filter((course) => !fromGuide || guideCourses?.has(course.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      const selectionAvailable = choices.some((course) => course.id === selectedCourseId);
      if ((!fromGuide || guideCourses) && !selectionAvailable) selectedCourseId = '';
      courseFilter.replaceChildren(new Option('Все курсы', ''), ...choices.map((course) => {
        const label = idsByName.get(course.name) === null ? `${course.name} · ${course.id}` : course.name;
        return new Option(label, course.id);
      }));
      courseFilter.value = selectionAvailable ? selectedCourseId : '';
      courseFilter.disabled = choices.length === 0;
    }

    async function loadGuideCourses(credentials) {
      const request = ++guideRequest;
      const isCurrent = () => generation === current && guideRequest === request;
      guideCourses = null;
      signIn.hidden = !credentials;
      signInButton.disabled = true;
      retryGuide.hidden = true;
      guideMessage.textContent = credentials ? 'Входим в справочник…' : 'Загружаем курсы из твоего расписания…';
      updateCourseFilter();
      draw();

      try {
        if (credentials) {
          const signedIn = await schedule.loginGuide(credentials);
          if (!isCurrent()) return;
          if (!signedIn) {
            guideMessage.textContent = 'Не удалось войти в справочник. Проверь логин и пароль.';
            return;
          }
          guideMessage.textContent = 'Загружаем курсы из твоего расписания…';
        }
        const result = await schedule.loadPersonalCourses();
        if (!isCurrent()) return;
        signIn.hidden = !result.loginRequired;
        if (result.loginRequired) {
          guideMessage.textContent = 'Войди в справочник, чтобы показать задания из своего расписания.';
          return;
        }
        if (!result.groupId) {
          guideMessage.textContent = 'Справочник не нашёл твою группу.';
          retryGuide.hidden = false;
          return;
        }
        guideCourses = result.courses;
        guideMessage.textContent = result.failedViews ? 'Часть расписания не загрузилась. Список курсов может быть неполным.' : '';
        retryGuide.hidden = !result.failedViews;
        updateCourseFilter();
        draw();
      } catch {
        if (isCurrent()) {
          guideMessage.textContent = 'Не удалось загрузить курсы из твоего расписания.';
          retryGuide.hidden = false;
        }
      } finally {
        if (isCurrent()) signInButton.disabled = false;
      }
    }

    function updateFilters() {
      const previousFilter = select.value;
      const tasks = enrolledTasks();
      const statuses = [...new Set(tasks.map(taskStatus))].filter(Boolean);
      statuses.sort((a, b) => a.localeCompare(b, 'ru'));

      const filters = new Map([['all', 'Все задания']]);
      for (const status of statuses) filters.set('status:' + status, status);
      if (tasks.some((task) => task.graded)) filters.set('graded', 'Оценено');
      if (tasks.some((task) => !taskStatus(task))) filters.set('status:', 'Без статуса');

      select.replaceChildren();
      for (const [value, label] of filters) {
        const option = el('option', '', label);
        option.value = value;
        select.append(option);
      }
      select.value = filters.has(previousFilter) ? previousFilter : 'all';
    }

    const refresh = btn('Сканировать курсы', () => triggerScan(refresh, msg, current));
    tools.append(refresh, sourceFilter, courseFilter, select);
    content.append(tools, guideTools, msg, list);

    function draw() {
      timingObserver.disconnect();
      visibleTimings.clear();
      loadedTimings = new WeakSet();
      list.replaceChildren();
      const fromGuide = sourceFilter.value === 'guide';
      if (fromGuide && !guideCourses) {
        msg.textContent = '';
        return;
      }
      if (fromGuide && courseFilter.disabled) {
        msg.textContent = 'В расписании нет курсов, на которые ты записан в Moodle.';
        return;
      }
      if (!taskCache) {
        msg.textContent = 'Нажми «Сканировать курсы», чтобы получить актуальные данные.';
        return;
      }
      const tasks = enrolledTasks();
      const filter = select.value;
      const selectedCourse = courseFilter.value;
      const filtered = tasks.filter((task) => {
        const id = assignmentCourseId(task);
        return (!fromGuide || guideCourses.has(id)) && (!selectedCourse || selectedCourse === id) &&
          (filter === 'all' || filter === 'status:' + taskStatus(task) || (filter === 'graded' && task.graded));
      });
      msg.textContent = `Обновлено ${taskCache.time}. Показано ${filtered.length} из ${tasks.length}. Курсов с ошибкой — ${taskCache.fail}.`;
      for (const a of filtered) {
        const row = el('article', 'hui-item');
        const body = el('div');
        body.append(link(a.name, a.url), el('small', '', courses.get(assignmentCourseId(a))?.name || a.course));
        const timing = el('div', 'hui-task-timing');
        timing.dataset.assignmentUrl = a.url;
        timing.dataset.due = a.due || '';
        renderTiming(timing, a.due, readCachedTiming(a.url));
        body.append(timing);
        if (a.graded && a.grade) body.append(el('span', 'hui-task-chip hui-task-grade', 'Оценка: ' + a.grade));
        const statusLabel = a.graded ? 'Оценено' : a.status ||
          (a.statusReadFailed ? statusReadError : 'Статус неизвестен');
        const statusKind = a.graded ? 'graded' : a.kind;
        row.append(body, el('span', 'hui-task-chip hui-task-status ' + statusKind, statusLabel));
        list.append(row);
        timingObserver.observe(row);
      }
      if (!list.children.length) list.append(el('p', '', 'Нет заданий в этом фильтре.'));
    }

    sourceFilter.onchange = () => {
      const fromGuide = sourceFilter.value === 'guide';
      guideTools.hidden = !fromGuide;
      if (fromGuide && !guideCourses) {
        loadGuideCourses();
      } else {
        guideRequest++;
        password.value = '';
        updateCourseFilter();
        draw();
      }
    };
    courseFilter.onchange = () => {
      selectedCourseId = courseFilter.value;
      draw();
    };
    select.onchange = draw;
    refreshCourseView = () => {
      idsByName = courseIdsByName();
      updateCourseFilter();
      updateFilters();
      draw();
    };
    refreshCourseView();
  }

  const scheduleCache = new Map();

  function renderSchedule() {
    header('Расписание', '');
    if (!schedule) {
      content.append(link('Открыть справочник Герцена', 'https://guide.herzen.spb.ru/schedule'));
      return;
    }

    let groupId = schedule.getGroupId(readStore('scheduleGroup', ''));
    let mode = 'classes';
    let requestId = 0;
    const current = generation;
    const toolbar = el('div', 'hui-schedule-toolbar');
    const groupLabel = el('strong', 'hui-schedule-group');
    const controls = el('div', 'hui-schedule-controls');
    const views = new Map([
      ['classes', 'По дням недели'],
      ['by-dates', 'По датам'],
      ['credits-practice', 'Зачёты и практики'],
      ['exams', 'Экзамены']
    ].map(([view, label]) => [view, btn(label, () => selectMode(view))]));
    const original = link('В справочнике ↗', '', 'hui-schedule-link hui-schedule-original');
    const personal = btn('Моё расписание', () => selectPersonalGroup());
    original.target = '_blank';
    original.rel = 'noopener noreferrer';
    controls.append(...views.values());
    toolbar.append(groupLabel, personal, controls, original);
    controls.hidden = true;
    original.hidden = true;

    const { form: signIn, submit: signInButton, password } = createGuideSignIn(selectPersonalGroup);

    const changeGroup = el('details', 'hui-schedule-group-picker');
    const form = el('form', 'hui-schedule-controls');
    const input = el('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.value = groupId;
    input.setAttribute('aria-label', 'Номер группы или ссылка на расписание');
    const submit = el('button', '', 'Показать');
    submit.type = 'submit';
    const directory = link('Найти группу в справочнике ↗', 'https://guide.herzen.spb.ru/schedule', 'hui-schedule-link');
    directory.target = '_blank';
    directory.rel = 'noopener noreferrer';
    form.append(input, submit, directory);
    changeGroup.append(el('summary', '', 'Сменить группу'), form);
    const status = el('p', 'hui-schedule-message');
    status.setAttribute('role', 'status');
    const results = el('div', 'hui-schedule-results');
    content.append(toolbar, changeGroup, status, signIn, results);

    function drawSchedule(data) {
      groupLabel.textContent = data.group;
      status.textContent = data.sections.length ? '' : 'В этом разделе пока нет записей.';
      const showSectionTitles = data.sections.length > 1 || mode === 'credits-practice';
      for (const { title, days } of data.sections) {
        const section = el('section', 'hui-schedule-section');
        if (showSectionTitles && title) section.append(el('h2', '', title));
        for (const day of days) {
          const card = el('article', 'hui-schedule-day');
          card.append(el(showSectionTitles && title ? 'h3' : 'h2', '', day.label));
          for (const slot of day.slots) {
            const row = el('div', 'hui-schedule-slot');
            const lessons = el('ul', 'hui-schedule-lessons');
            for (const lesson of slot.lessons) {
              const item = el('li', 'hui-schedule-lesson');
              item.append(lesson.title.url ? link(lesson.title.text, lesson.title.url) : el('strong', '', lesson.title.text));
              for (const line of lesson.lines) {
                item.append(line.url ? link(line.text, line.url, 'hui-schedule-detail') :
                  el('span', 'hui-schedule-detail', line.text));
              }
              lessons.append(item);
            }
            if (slot.time) row.append(el('strong', 'hui-schedule-time', slot.time));
            row.append(lessons);
            card.append(row);
          }
          section.append(card);
        }
        results.append(section);
      }
    }

    async function selectMode(nextMode) {
      if (!groupId) return;
      mode = nextMode;
      controls.hidden = false;
      original.hidden = false;
      signIn.hidden = true;
      password.value = '';
      for (const [view, button] of views) {
        button.setAttribute('aria-pressed', String(view === mode));
      }
      original.href = schedule.getScheduleUrl(groupId, mode);
      results.replaceChildren();
      const request = ++requestId;
      const key = groupId + ':' + mode;
      const cached = scheduleCache.get(key);
      if (cached?.data && Date.now() - cached.checkedAt < 120000) {
        drawSchedule(cached.data);
        return;
      }
      status.textContent = 'Загружаем расписание…';
      const pending = cached?.pending || schedule.loadSchedule(groupId, mode).then((data) => {
        scheduleCache.set(key, { data, checkedAt: Date.now() });
        return data;
      }, (error) => {
        scheduleCache.delete(key);
        throw error;
      });
      if (!cached?.pending) scheduleCache.set(key, { pending });
      try {
        const data = await pending;
        if (request === requestId && current === generation) drawSchedule(data);
      } catch {
        if (request === requestId && current === generation) {
          status.textContent = 'Не удалось загрузить расписание. Можно повторить или открыть справочник.';
        }
      }
    }

    async function selectPersonalGroup(credentials) {
      const request = ++requestId;
      personal.disabled = true;
      signInButton.disabled = true;
      status.textContent = credentials ? 'Входим в справочник…' : 'Ищем личное расписание…';
      try {
        if (credentials) {
          const signedIn = await schedule.loginGuide(credentials);
          if (request !== requestId || current !== generation) return;
          if (!signedIn) {
            status.textContent = 'Не удалось войти в справочник. Проверь логин и пароль и попробуй ещё раз.';
            return;
          }
          status.textContent = 'Ищем личное расписание…';
        }
        const found = await schedule.findPersonalGroup();
        if (request !== requestId || current !== generation) return;
        signIn.hidden = !found.loginRequired;
        if (signIn.hidden) password.value = '';
        if (!found.groupId) {
          status.textContent = found.loginRequired
            ? (credentials ? 'Справочник снова запросил вход. Попробуй ещё раз.' : 'Войди в справочник, чтобы увидеть своё расписание.')
            : 'В справочнике нет ссылки на твою группу. Можно выбрать её вручную.';
          return;
        }
        groupId = found.groupId;
        input.value = groupId;
        saveStore('scheduleGroup', '');
        groupLabel.textContent = 'Группа ' + groupId;
        await selectMode(mode);
      } catch {
        if (request === requestId && current === generation) {
          status.textContent = 'Не удалось получить личное расписание. Можно повторить или выбрать группу вручную.';
        }
      } finally {
        personal.disabled = false;
        signInButton.disabled = false;
      }
    }

    form.onsubmit = (event) => {
      event.preventDefault();
      const nextGroup = schedule.getGroupId(input.value);
      if (!nextGroup) {
        input.setCustomValidity('Введи номер группы или вставь ссылку на её расписание.');
        input.reportValidity();
        return;
      }
      groupId = nextGroup;
      input.value = groupId;
      groupLabel.textContent = 'Группа ' + groupId;
      saveStore('scheduleGroup', groupId);
      changeGroup.open = false;
      selectMode(mode);
    };
    input.oninput = () => input.setCustomValidity('');
    if (groupId) {
      groupLabel.textContent = 'Группа ' + groupId;
      selectMode(mode);
    } else {
      selectPersonalGroup();
    }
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
    activeTaskTiming?.disconnect();
    activeTaskTiming = null;
    refreshCourseView = null;
    generation++;
    view = location.hash.replace('#hui-', '') || 'dashboard';
    if (!['dashboard', 'courses', 'favorites', 'tasks', 'schedule', 'notes', 'settings'].includes(view)) {
      view = 'courses';
    }
    fillSide(side, view);
    if (view === 'dashboard') renderDashboard();
    else if (view === 'tasks') renderTasks();
    else if (view === 'schedule') renderSchedule();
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

    if (courses.size > 0 || ['#hui-schedule', '#hui-courses', '#hui-tasks'].includes(location.hash)) {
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
        const found = parser.extractCourses(document, location.href);
        if (found.size > 0) {
          courses = found;
          earlySynced = true;
          streamObserver.disconnect();
          streamObserver = null;
          saveStore('coursesCache', [...courses.values()]);
          if (refreshCourseView) refreshCourseView();
          else if (view !== 'schedule') render();
        }
      });
      streamObserver.observe(document.body, { childList: true, subtree: true });
    }

    onDomReady(() => {
      if (streamObserver) {
        streamObserver.disconnect();
        streamObserver = null;
      }

      if (parser.isLoginFormPresent(document)) {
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
      const fresh = parser.extractCourses(document, location.href);

      if (!fresh.size) {
        if (!courses.size && !refreshCourseView && view !== 'schedule' && parser.getMainContainer(document)) {
          render();
          return;
        }
        if (!courses.size && !['schedule', 'courses', 'tasks'].includes(view)) {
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
        if (refreshCourseView) {
          refreshCourseView();
          if (metaChanged) fillSide(side, view);
        } else if (!['notes', 'settings', 'schedule'].includes(view)) {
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
    if (pageKind === 'home') initHomePage();
    else initInnerPage();
  });
})();
