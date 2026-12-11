(() => {
  'use strict';

  const LOGIN_FORM = 'form#login, form[action*="/login/index.php"] input[type=password]';
  const MAIN_REGION = '#region-main';
  const BREADCRUMB = '.breadcrumb, .breadcrumb-nav';
  const COURSE_SECTIONS = '.course-content li.section';
  const COURSE_ACTIVITIES = '.course-content li.activity';
  const SECTION_TOGGLES = '.toggle, .section-toggler, .section-toggle';
  const ACTIVITY_NAME = '.instancename';
  const SKIP_BREADCRUMB_PATHS = new Set(['/', '/my/', '/my', '/course/index.php']);
  const UPLOAD_MODS = new Set(['assign', 'assignment', 'workshop']);

  const cleanText = (text) => (text || '').replace(/\s+/g, ' ').trim();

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

  function extractCourses(doc, baseUrl) {
    const courses = new Map();
    const origin = new URL(baseUrl).origin;
    for (const link of doc.querySelectorAll('.block_navigation a[href], .drawer a[href], .block_myoverview a[href]')) {
      try {
        const url = new URL(link.getAttribute('href'), origin);
        const id = url.searchParams.get('id');
        if (url.origin !== origin || url.pathname !== '/course/view.php' || !id) continue;
        const name = cleanText(link.title || link.textContent);
        if (name && !courses.has(id)) courses.set(id, { id, name, url: url.href });
      } catch {
        // Ignore malformed links.
      }
    }
    return courses;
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

  async function fetchDocument(url, origin) {
    if (url.origin !== origin) throw Error('URL is outside the Moodle origin');
    const response = await fetch(url, { credentials: 'same-origin', signal: AbortSignal.timeout(20000) });
    if (!response.ok || getPageKind(new URL(response.url).pathname) === 'login') throw Error('Moodle page unavailable');
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    if (isLoginFormPresent(doc)) throw Error('Moodle login required');
    return doc;
  }

  function extractAssignments(doc, origin, courseName) {
    const assignments = [];
    for (const link of doc.querySelectorAll(`${MAIN_REGION} a[href*="/mod/assign/view.php"]`)) {
      try {
        const url = new URL(link.getAttribute('href'), origin);
        const id = url.searchParams.get('id');
        if (url.origin !== origin || !id) continue;
        const name = cleanText(link.querySelector(ACTIVITY_NAME)?.textContent || link.textContent);
        if (name) assignments.push({ id, name, url: url.href, course: courseName });
      } catch {
        // Ignore malformed links.
      }
    }
    return assignments;
  }

  function parseAssignmentStatus(doc) {
    let rows = doc.querySelectorAll('.submissionstatustable tr, .submissionstatus tr');
    if (!rows.length) rows = doc.querySelectorAll(`${MAIN_REGION} table tr`);

    let status = '';
    let fallbackStatus = '';
    let due = '';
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
      if (/^(срок сдачи|срок выполнения|последний срок|due date)$/.test(label)) due = value;
    }

    // Moodle can omit the status class when no submission exists.
    if (kind === 'unknown' && /^(нет ответа на задание|нет ответа|нет попыток|ни одной попытки|no submission|no attempt(?:\s+has been made)?|nothing has been submitted for this assignment)$/i.test(fallbackStatus)) {
      kind = 'pending';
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
    return { status: status || fallbackStatus, due, kind, graded, grade };
  }

  async function runPool(items, work) {
    let index = 0;
    const workers = Array.from({ length: Math.min(5, items.length) }, async () => {
      while (index < items.length) {
        const item = items[index++];
        await work(item);
      }
    });
    await Promise.all(workers);
  }

  async function scanAssignments(courses, baseUrl, onProgress) {
    const origin = new URL(baseUrl).origin;
    const entries = new Map();
    const courseList = [...courses];
    let fail = 0;
    let coursesDone = 0;

    await runPool(courseList, async (course) => {
      try {
        const doc = await fetchDocument(new URL(course.url, origin), origin);
        for (const item of extractAssignments(doc, origin, course.name)) {
          if (!entries.has(item.id)) entries.set(item.id, item);
        }
      } catch {
        fail++;
      } finally {
        onProgress?.({ phase: 'courses', done: ++coursesDone, total: courseList.length });
      }
    });

    const list = [...entries.values()];
    let assignmentsDone = 0;
    await runPool(list, async (item) => {
      try {
        const doc = await fetchDocument(new URL(item.url), origin);
        Object.assign(item, parseAssignmentStatus(doc));
      } catch {
        item.kind = 'unknown';
        item.statusReadFailed = true;
      } finally {
        onProgress?.({ phase: 'assignments', done: ++assignmentsDone, total: list.length });
      }
    });
    return { list, fail };
  }

  globalThis.__HUI_PARSER__ = {
    getPageKind,
    isLoginFormPresent,
    getMainContainer,
    readPageTitle,
    readSiteMeta,
    extractCourses,
    parseBreadcrumbs,
    readCurrentCourse,
    readCourseGradesUrl,
    findSections,
    findActivities,
    findSectionFromTarget,
    readSectionTitle,
    inspectActivity,
    inspectSection,
    scanAssignments
  };
})();
