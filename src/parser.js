(() => {
  'use strict';

  const LOGIN_FORM = 'form#login, form[action*="/login/index.php"] input[type=password]';
  const MAIN_REGION = '#region-main';
  const BREADCRUMB = '.breadcrumb, .breadcrumb-nav';
  const COURSE_SECTIONS = '.course-content li.section';
  const COURSE_ACTIVITIES = '.course-content li.activity';
  const SECTION_TOGGLES = '.toggle, .section-toggler, .section-toggle';
  const ACTIVITY_NAME = '.instancename';
  const ASSIGNMENT_LINK = 'a[href*="/mod/assign/view.php"]';
  const ASSIGNMENT_STATUS_KEYS = new Map([
    ['submissionstatus_', 'pending'],
    ['submissionstatus_new', 'pending'],
    ['submissionstatus_draft', 'pending'],
    ['submissionstatus_reopened', 'pending'],
    ['noattempt', 'pending'],
    ['nosubmission', 'pending'],
    ['nosubmissionyet', 'pending'],
    ['submissionstatus_submitted', 'submitted']
  ]);
  const SKIP_BREADCRUMB_PATHS = new Set(['/', '/my/', '/my', '/course/index.php']);
  const UPLOAD_MODS = new Set(['assign', 'assignment', 'workshop']);
  const SCAN_CONCURRENCY = 5;
  const SCAN_REQUESTS_PER_SECOND = 8;
  const SCAN_REQUEST_TIMEOUT_MS = 12000;
  const GRADED_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
  const SCAN_RETRY_DELAY_MS = 60000;
  const scanRequestStarts = [];
  let scanRetryAt = 0;
  let requestQueue = Promise.resolve();

  const cleanText = (text) => (text || '').replace(/\s+/g, ' ').trim();
  const DEADLINE_MONTHS = [
    'января jan', 'февраля feb', 'марта mar', 'апреля apr', 'мая may', 'июня jun',
    'июля jul', 'августа aug', 'сентября sep', 'октября oct', 'ноября nov', 'декабря dec'
  ];

  function parseAssignmentDeadline(value) {
    const dateText = typeof value === 'string' ? cleanText(value) : '';
    if (/^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}.*(?:z|[+-]\d{2}:?\d{2})$/i.test(dateText)) {
      const timestamp = Date.parse(dateText);
      return Number.isFinite(timestamp) ? timestamp : null;
    }

    const text = dateText.toLowerCase();
    const dayFirst = text.match(/\b(\d{1,2})[.\s]+([\p{L}]+|\d{1,2})[.\s]+(\d{4})\b/u);
    const monthFirst = text.match(/\b([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/);
    if (!dayFirst && !monthFirst) return null;
    const [, day, month, year] = dayFirst || [null, monthFirst[2], monthFirst[1], monthFirst[3]];
    const monthIndex = /^\d+$/.test(month) ? Number(month) - 1 : DEADLINE_MONTHS.findIndex((names) => {
      const [russian, english] = names.split(' ');
      return month === russian || month.startsWith(english);
    });
    if (monthIndex < 0 || monthIndex > 11) return null;

    const [, hour = '23', minute = '59', period] = text.match(/\b(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?/i) || [];
    const hours = period ? Number(hour) % 12 + (period === 'p' ? 12 : 0) : Number(hour);
    if (hours > 23 || Number(minute) > 59 || (period && (Number(hour) < 1 || Number(hour) > 12))) return null;
    const date = new Date(Number(year), monthIndex, Number(day), hours, Number(minute));
    return date.getDate() === Number(day) ? date.getTime() : null;
  }

  function readAssignmentDeadline(element, text) {
    const datetime = element?.querySelector('time[datetime]')?.getAttribute('datetime');
    return parseAssignmentDeadline(datetime) ?? parseAssignmentDeadline(text);
  }

  function getPageKind(path) {
    if (path.startsWith('/login/')) return 'login';
    if (/^\/my\/?$/.test(path)) return 'home';
    if (path === '/course/view.php') return 'course';
    if (path.startsWith('/grade/')) return 'grades';
    if (path.startsWith('/calendar/')) return 'calendar';
    if (path.startsWith('/user/files')) return 'files';
    return 'other';
  }

  function isLoginFormPresent(doc) {
    return Boolean(doc.querySelector(LOGIN_FORM));
  }

  function getMainContainer(doc) {
    return doc.querySelector(MAIN_REGION);
  }

  function readPageTitle(doc) {
    return doc.title.split(':')[0].trim();
  }

  function readSiteMeta(doc) {
    const logoSrc = doc.querySelector('#logo img, .logo img, .headermain img, header img, .navbar img')?.src || '';
    const uniTitle = cleanText(doc.querySelector('.headermain, .site-name, .logo')?.textContent);
    const profileUrl = doc.querySelector('.usermenu a[href*="/user/profile.php"], a[href*="/user/profile.php"]')?.href || '';
    return { logoSrc, uniTitle, profileUrl };
  }

  function readCourseLinks(links, baseUrl, origin = new URL(baseUrl).origin) {
    const courses = new Map();
    for (const link of links) {
      try {
        const url = new URL(link.getAttribute('href'), baseUrl);
        const id = url.searchParams.get('id');
        if (url.origin !== origin || url.username || url.password || url.pathname !== '/course/view.php' || !id) continue;
        const name = cleanText(link.title || link.textContent);
        if (name && !courses.has(id)) courses.set(id, { id, name, url: url.href });
      } catch {
        // Ignore malformed links.
      }
    }
    return courses;
  }

  function extractCourses(doc, baseUrl) {
    const links = doc.querySelectorAll('.block_navigation a[href], .drawer a[href], .block_myoverview a[href]');
    return readCourseLinks(links, new URL(baseUrl).origin);
  }

  function parseBreadcrumbs(doc, native, baseUrl) {
    const breadcrumb = doc.querySelector(BREADCRUMB);
    const origin = new URL(baseUrl).origin;
    const trail = [];
    for (const link of breadcrumb?.querySelectorAll('a[href]') || []) {
      try {
        const url = new URL(link.href, baseUrl);
        const name = cleanText(link.title || link.textContent);
        if (name && url.origin === origin && !SKIP_BREADCRUMB_PATHS.has(url.pathname)) {
          trail.push({ name, url: url.href });
        }
      } catch {
        // Ignore malformed links.
      }
    }
    const last = breadcrumb?.querySelector('li:last-child');
    const currentTitle = cleanText(last?.textContent || native.querySelector('h2,h1')?.textContent || '');
    return { trail, currentTitle };
  }

  function readCurrentCourse(doc) {
    const link = [...doc.querySelectorAll('.breadcrumb a, .breadcrumb-nav a')]
      .find((item) => item.href.includes('/course/view.php'));
    return link ? { name: cleanText(link.textContent), url: link.href } : null;
  }

  function readCourseGradesUrl(doc) {
    const nav = doc.querySelector('.block_navigation');
    if (!nav) return null;
    const link = [...nav.querySelectorAll('a[href]')].find((item) => /\/grade\/report\//.test(item.href));
    return link?.href || null;
  }

  function findSections(native) {
    return native.querySelectorAll(COURSE_SECTIONS);
  }

  function findActivities(native) {
    return native.querySelectorAll(COURSE_ACTIVITIES);
  }

  function findSectionFromTarget(target) {
    return target.closest?.('li.section');
  }

  function readSectionTitle(section) {
    const heading = section.querySelector('.sectionname,.section-title,h3,h2');
    return heading ? cleanText(heading.textContent) : null;
  }

  function inspectActivity(row) {
    const link = [...row.querySelectorAll('a[href*="/mod/"]')].find(
      (item) => item.querySelector(ACTIVITY_NAME) || item.matches('.aalink') || item.closest('.activityinstance')
    );
    if (!link) return null;

    const type = /\/mod\/([^/?#]+)/.exec(link.getAttribute('href') || '')?.[1] || '';
    const legacyIcons = [...row.querySelectorAll(
      '.activityiconcontainer,.modicon,img.activityicon,.activity-icon,.activityicon,.activityinstance > img,.aalink > img'
    )].filter((icon) => !icon.contains(link));

    return { link, type, isUpload: UPLOAD_MODS.has(type), legacyIcons };
  }

  function isSectionCollapsed(section, toggle) {
    const state = toggle.closest('[aria-expanded]')?.getAttribute('aria-expanded');
    if (state != null) return state === 'false';
    return /\b(collapsed|closed)\b/.test(toggle.className + ' ' + section.className) ||
      section.querySelector('.content > ul.section')?.hidden === true;
  }

  function inspectSection(section) {
    const heading = section.querySelector('.sectionname,.section-title,.section-title-text,.sectionhead,h3,h2');
    const control = [...section.querySelectorAll(`${SECTION_TOGGLES}, [data-toggle="collapse"], [aria-expanded]`)].find(
      (item) =>
        !item.closest('li.activity') &&
        (item.matches('a,button,[role=button]') || item.hasAttribute('onclick') || item.hasAttribute('data-toggle'))
    );
    const candidates = new Set(section.querySelectorAll(SECTION_TOGGLES));
    if (control) candidates.add(control);

    const arrows = [];
    for (const toggle of candidates) {
      if (
        toggle.closest('li.activity') ||
        findSectionFromTarget(toggle) !== section ||
        toggle.querySelector('h2,h3,h4,.sectionname,.section-title') ||
        toggle.textContent.replace(/[\s▾▸▼▶▴▿⌄⌃]/g, '') ||
        toggle.querySelector(SECTION_TOGGLES)
      ) continue;
      arrows.push({ element: toggle, collapsed: isSectionCollapsed(section, toggle) });
    }
    return { heading, control, arrows };
  }

  async function fetchMoodleResponse(url, origin, credentials) {
    if (url.origin !== origin) throw Error('URL is outside the Moodle origin');
    const response = await fetch(url, { credentials, signal: AbortSignal.timeout(SCAN_REQUEST_TIMEOUT_MS) });
    if (response.status === 429 || response.status === 503) {
      const retryAfter = response.headers.get('Retry-After');
      const now = Date.now();
      const retryAt = /^\d+$/.test(retryAfter || '') ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
      scanRetryAt = Math.max(scanRetryAt, now + SCAN_RETRY_DELAY_MS, Number.isFinite(retryAt) ? retryAt : 0);
    }
    if (!response.ok || getPageKind(new URL(response.url).pathname) === 'login') throw Error('Moodle page unavailable');
    return response;
  }

  async function parseMoodleDocument(response) {
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    if (isLoginFormPresent(doc)) throw Error('Moodle login required');
    return doc;
  }

  async function loadCourseCatalog(url, origin) {
    const response = await fetchMoodleResponse(url, origin, 'same-origin');
    if (new URL(response.url).origin !== origin) throw Error('Moodle course catalog unavailable');
    const template = document.createElement('template');
    template.innerHTML = await response.text();
    const main = getMainContainer(template.content);
    if (!main) throw Error('Moodle course catalog unavailable');

    function catalogLinks(selector) {
      return [...new Map([...main.querySelectorAll(selector)].flatMap((anchor) => {
        const href = anchor.getAttribute('href');
        if (!href || href.startsWith('#')) return [];
        let target;
        try {
          target = new URL(href, response.url);
        } catch {
          return [];
        }
        if (target.origin !== origin || target.username || target.password ||
            !['/course/index.php', '/course/search.php'].includes(target.pathname)) return [];
        const name = cleanText(anchor.textContent);
        return name ? [[target.href, { name, url: target }]] : [];
      })).values()];
    }

    return {
      courses: readCourseLinks(main.querySelectorAll('.coursename a[href]'), response.url),
      categories: catalogLinks('.categoryname a[href], .viewmore a[href], a.viewmore[href]'),
      pages: catalogLinks('.pagination a[href]')
    };
  }

  async function requestMoodle(url, origin, credentials = 'same-origin') {
    requestQueue = requestQueue.then(async () => {
      if (scanRetryAt > Date.now()) return;
      if (scanRequestStarts.length === SCAN_REQUESTS_PER_SECOND) {
        const delay = Math.ceil(scanRequestStarts[0] + 1000 - performance.now());
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
        scanRequestStarts.shift();
      }
      if (scanRetryAt <= Date.now()) scanRequestStarts.push(performance.now());
    });
    await requestQueue;
    if (scanRetryAt > Date.now()) throw Error('Moodle scan paused');
    return fetchMoodleResponse(url, origin, credentials);
  }

  async function loadAssignmentStatusLabels(origin, lang, request) {
    const strings = [...ASSIGNMENT_STATUS_KEYS.keys()].map((stringid) => ({ stringid, component: 'mod_assign', lang }));
    const url = new URL('/lib/ajax/service-nologin.php', origin);
    url.searchParams.set('info', 'core_get_strings');
    url.searchParams.set('args', JSON.stringify([{ index: 0, methodname: 'core_get_strings', args: { strings } }]));

    const labels = new Map();
    const response = await request(url, 'omit');
    const [result] = await response.json();
    if (result?.error || !Array.isArray(result?.data)) return labels;

    for (const { stringid, string } of result.data) {
      const kind = ASSIGNMENT_STATUS_KEYS.get(stringid);
      const label = typeof string === 'string' ? cleanText(string) : '';
      if (!kind || !label || label.startsWith('[[')) continue;
      const previous = labels.get(label);
      labels.set(label, previous && previous !== kind ? 'unknown' : kind);
    }
    return labels;
  }

  function extractAssignments(doc, origin, courseName) {
    const assignments = [];
    for (const link of doc.querySelectorAll(`${MAIN_REGION} ${ASSIGNMENT_LINK}`)) {
      const assignment = readAssignmentLink(link, origin, courseName);
      if (assignment) assignments.push(assignment);
    }
    return assignments;
  }

  function readAssignmentLink(link, origin, courseName) {
    try {
      const url = new URL(link.getAttribute('href'), origin);
      const id = url.searchParams.get('id');
      if (url.origin !== origin || url.pathname !== '/mod/assign/view.php' || !id) return null;
      const name = cleanText(link.querySelector(ACTIVITY_NAME)?.textContent || link.textContent);
      return name ? { id, name, url: url.href, course: courseName } : null;
    } catch {
      return null;
    }
  }

  function parseAssignmentIndex(doc, origin, courseName, statusLabels) {
    const main = getMainContainer(doc);
    if (!main) return null;
    const table = main.querySelector(`table ${ASSIGNMENT_LINK}`)?.closest('table');
    if (!table) {
      const emptyIndex = doc.body.id === 'page-mod-assign-index' && !main.querySelector(`table, ${ASSIGNMENT_LINK}`);
      return emptyIndex ? [] : null;
    }

    const columns = [...table.querySelectorAll('thead th')].map((cell) => cleanText(cell.textContent).toLowerCase());
    const dueColumn = columns.findIndex((label) => /^(последний срок сдачи|срок сдачи|due date)$/.test(label));
    const statusColumn = columns.findIndex((label) => /^(ответ|submission|submission status)$/.test(label));
    const gradeColumn = columns.findIndex((label) => /^(оценка|grade)$/.test(label));
    if ([dueColumn, statusColumn, gradeColumn].includes(-1)) return null;

    const assignments = [];
    for (const row of table.querySelectorAll('tbody tr')) {
      const link = row.querySelector(ASSIGNMENT_LINK);
      if (!link) continue;
      const item = readAssignmentLink(link, origin, courseName);
      if (!item) continue;
      if (!row.cells[dueColumn] || !row.cells[statusColumn] || !row.cells[gradeColumn]) return null;

      const date = cleanText(row.cells[dueColumn].textContent);
      const status = cleanText(row.cells[statusColumn].textContent);
      const score = cleanText(row.cells[gradeColumn].textContent);
      const due = /^[-–—]$/.test(date) ? '' : date;
      const dueAt = readAssignmentDeadline(row.cells[dueColumn], due);
      const grade = /^[-–—]$/.test(score) ? '' : score;
      const kind = statusLabels.get(status) || 'unknown';
      assignments.push({ ...item, due, dueAt, status, kind, grade, graded: Boolean(grade), checkedAt: Date.now() });
    }
    return assignments;
  }

  function readActivityDates(doc) {
    const dates = { opens: '', due: '', dueAt: null, closes: '', closesAt: null };
    for (const label of doc.querySelectorAll(`${MAIN_REGION} .activity-dates strong`)) {
      const heading = cleanText(label.textContent);
      const value = cleanText(label.parentElement.textContent).slice(heading.length).trim();
      if (/^(открыто с|opens?|opened|allow submissions from):$/i.test(heading)) dates.opens = value;
      if (/^(срок сдачи|due(?: date)?):$/i.test(heading)) {
        dates.due = value;
        dates.dueAt = readAssignmentDeadline(label.parentElement, value);
      }
      if (/^(закрывается|закрыто с|дата запрета отправки|запретить отправку с|closes?|closed|cut-off date):$/i.test(heading)) {
        dates.closes = value;
        const datetime = label.parentElement.querySelector('time[datetime]')?.getAttribute('datetime');
        const timestamp = datetime && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(datetime) ? Date.parse(datetime) : NaN;
        if (Number.isFinite(timestamp)) dates.closesAt = timestamp;
      }
    }
    return dates;
  }

  function readTimingNotice(main) {
    const overdue = main.querySelector('.submissionstatustable .overdue, .submissionstatus .overdue');
    if (overdue) return { text: cleanText(overdue.textContent), overdue: true };
    const remaining = main.querySelector('.submissionstatustable .timeremaining, .submissionstatus .timeremaining');
    return { text: cleanText(remaining?.textContent), overdue: false };
  }

  async function loadAssignmentTiming(url, baseUrl) {
    const origin = new URL(baseUrl).origin;
    const assignmentUrl = new URL(url, origin);
    if (assignmentUrl.origin !== origin || assignmentUrl.pathname !== '/mod/assign/view.php' ||
        !assignmentUrl.searchParams.has('id')) throw Error('Invalid Moodle assignment URL');
    const pageUrl = new URL(assignmentUrl.pathname, origin);
    pageUrl.searchParams.set('id', assignmentUrl.searchParams.get('id'));

    const doc = await parseMoodleDocument(await requestMoodle(pageUrl, origin));
    const main = getMainContainer(doc);
    if (!main || doc.body.id !== 'page-mod-assign-view') throw Error('Moodle assignment unavailable');
    const dates = readActivityDates(doc);
    const dateRows = main.querySelectorAll('.submissionstatustable tr, .submissionstatus tr');
    for (const row of dateRows) {
      const [label, value] = row.cells;
      if (!value) continue;
      const heading = cleanText(label.textContent);
      if (/^(срок сдачи|последний срок сдачи|due date)$/i.test(heading)) {
        dates.due ||= cleanText(value.textContent);
      }
      if (/^(дата запрета отправки|закрывается|cut-off date)$/i.test(heading)) {
        dates.closes ||= cleanText(value.textContent);
      }
    }
    const canSubmit = Boolean(main.querySelector(
      'form input[name="action"][value="editsubmission"], form input[name="action"][value="submit"], ' +
      'a[href*="action=editsubmission"]'
    ));
    return { ...dates, notice: readTimingNotice(main), canSubmit };
  }

  function parseAssignmentStatus(doc, statusLabels) {
    let rows = doc.querySelectorAll('.submissionstatustable tr, .submissionstatus tr');
    if (!rows.length) rows = doc.querySelectorAll(`${MAIN_REGION} table tr`);

    let status = '';
    let fallbackStatus = '';
    let due = '';
    let dueAt = null;
    let kind = 'unknown';
    let graded = false;
    for (const row of rows) {
      const cells = row.cells;
      if (cells.length < 2) continue;
      const label = cleanText(cells[0].textContent).toLowerCase();
      const cell = cells[1];
      const value = cleanText(cell.textContent);

      if (cell.matches('.submissionstatussubmitted')) {
        status = value;
        kind = 'submitted';
      } else if (cell.matches('.submissionstatusdraft, .submissionstatusnew, .submissionstatusreopened')) {
        status = value;
        kind = 'pending';
      } else if (label === 'состояние ответа на задание' || label === 'submission status') {
        fallbackStatus = value;
      }

      if (cell.matches('.submissiongraded')) graded = true;
      if (/^(срок сдачи|срок выполнения|последний срок сдачи|последний срок|due date)$/.test(label)) {
        due = /^[-–—]$/.test(value) ? '' : value;
        dueAt = readAssignmentDeadline(cell, due);
      }
    }

    let grade = '';
    if (graded) {
      for (const row of doc.querySelectorAll(`${MAIN_REGION} .feedback tr`)) {
        const [label, value] = row.cells;
        if (value && /^(оценка|grade)$/i.test(cleanText(label.textContent))) {
          grade = cleanText(value.textContent);
          break;
        }
      }
    }
    const activityDates = dueAt === null ? readActivityDates(doc) : null;
    return {
      status: status || fallbackStatus,
      due: due || activityDates?.due || '',
      dueAt: dueAt ?? activityDates?.dueAt ?? null,
      kind: kind === 'unknown' ? statusLabels.get(fallbackStatus) || kind : kind,
      graded,
      grade
    };
  }

  async function runPool(items, work, isPaused) {
    let index = 0;
    const workers = Array.from({ length: Math.min(SCAN_CONCURRENCY, items.length) }, async () => {
      while (index < items.length && !isPaused()) {
        const item = items[index++];
        await work(item);
      }
    });
    await Promise.all(workers);
  }

  async function scanAssignments(courses, baseUrl, { onProgress, previous = [] } = {}) {
    if (scanRetryAt > Date.now()) return { retryAt: scanRetryAt };

    const isPaused = () => scanRetryAt > Date.now();
    const origin = new URL(baseUrl).origin;
    const entries = new Map();
    const courseList = [...courses];
    const scannedCourseIds = [];
    const previousById = new Map(previous.map((item) => [item.id, item]));
    const freshAfter = Date.now() - GRADED_CACHE_MAX_AGE_MS;
    const statusLabelsByLanguage = new Map();
    let fail = 0;
    let coursesDone = 0;

    const request = (url, credentials) => requestMoodle(new URL(url, origin), origin, credentials);

    async function requestPage(url) {
      return parseMoodleDocument(await request(url));
    }

    function getStatusLabels(doc) {
      const lang = (doc.documentElement.lang || 'en').toLowerCase().replaceAll('-', '_');
      if (!statusLabelsByLanguage.has(lang)) {
        statusLabelsByLanguage.set(lang, loadAssignmentStatusLabels(origin, lang, request).catch(() => new Map()));
      }
      return statusLabelsByLanguage.get(lang);
    }

    await runPool(courseList, async (course) => {
      try {
        const courseUrl = new URL(course.url, origin);
        const courseId = courseUrl.searchParams.get('id');
        if (courseUrl.origin !== origin || !courseId) throw Error('Invalid Moodle course URL');
        const indexUrl = new URL('/mod/assign/index.php', origin);
        indexUrl.searchParams.set('id', courseId);
        const index = await requestPage(indexUrl);
        let assignments = parseAssignmentIndex(index, origin, course.name, await getStatusLabels(index));
        if (assignments === null) {
          const coursePage = await requestPage(courseUrl);
          assignments = extractAssignments(coursePage, origin, course.name);
          if (!assignments.length && (!getMainContainer(coursePage) || !/^page-course-view(?:-|$)/.test(coursePage.body.id))) {
            throw Error('Moodle course unavailable');
          }
        }
        for (const item of assignments) {
          if (!entries.has(item.id)) entries.set(item.id, { ...item, courseId });
        }
        scannedCourseIds.push(courseId);
      } catch {
        fail++;
      } finally {
        onProgress?.({ phase: 'courses', done: ++coursesDone, total: courseList.length });
      }
    }, isPaused);
    if (isPaused()) return { retryAt: scanRetryAt };

    const list = [...entries.values()];
    const details = list.filter((item) => item.kind === undefined);
    let assignmentsDone = 0;
    await runPool(details, async (item) => {
      try {
        const cached = previousById.get(item.id);
        if (cached?.graded && cached.kind === 'submitted' && cached.url === item.url && cached.checkedAt >= freshAfter) {
          const { status, due, dueAt, kind, graded, grade, checkedAt } = cached;
          Object.assign(item, { status, due, dueAt, kind, graded, grade, checkedAt });
        } else {
          const doc = await requestPage(item.url);
          const detail = parseAssignmentStatus(doc, await getStatusLabels(doc));
          Object.assign(item, detail, {
            due: detail.due || item.due || '',
            grade: detail.grade || item.grade || '',
            graded: detail.graded || Boolean(item.graded),
            checkedAt: Date.now()
          });
        }
      } catch {
        if (item.kind === undefined) {
          item.kind = 'unknown';
          item.statusReadFailed = true;
        }
      } finally {
        onProgress?.({ phase: 'assignments', done: ++assignmentsDone, total: details.length, found: list.length });
      }
    }, isPaused);
    if (isPaused()) return { retryAt: scanRetryAt };
    return { list, fail, scannedCourseIds };
  }

  globalThis.__HUI_PARSER__ = {
    getPageKind,
    isLoginFormPresent,
    getMainContainer,
    readPageTitle,
    readSiteMeta,
    extractCourses,
    readCourseLinks,
    loadCourseCatalog,
    parseBreadcrumbs,
    readCurrentCourse,
    readCourseGradesUrl,
    findSections,
    findActivities,
    findSectionFromTarget,
    readSectionTitle,
    inspectActivity,
    inspectSection,
    loadAssignmentTiming,
    parseAssignmentDeadline,
    scanAssignments
  };
})();
