(() => {
  'use strict';

  const GUIDE_ORIGIN = 'https://guide.herzen.spb.ru';
  const MOODLE_ORIGIN = 'https://moodle.herzen.spb.ru';
  const SCHEDULE_VIEWS = ['classes', 'by-dates', 'credits-practice', 'exams'];
  const SCHEDULE_LINK_HOSTS = new Set(['guide.herzen.spb.ru', 'moodle.herzen.spb.ru', 'atlas.herzen.spb.ru']);
  const cleanText = (node) => (node?.textContent || '').replace(/\s+/g, ' ').trim();

  function getGroupId(value) {
    const text = String(value ?? '').trim();
    if (/^[1-9]\d{0,8}$/.test(text)) return text;
    try {
      const url = new URL(text);
      if (url.origin !== GUIDE_ORIGIN) return '';
      return url.pathname.match(/^(?:\/index\.php)?\/schedule\/([1-9]\d{0,8})(?:\/(?:classes|by-dates|credits-practice|exams))?\/?$/)?.[1] || '';
    } catch {
      return '';
    }
  }

  function getScheduleUrl(groupId, view) {
    return `${GUIDE_ORIGIN}/schedule/${groupId}/${view}`;
  }

  function readLine(node) {
    const text = cleanText(node);
    const href = node.querySelector('a[href]')?.getAttribute('href');
    if (href) {
      try {
        const url = new URL(href, GUIDE_ORIGIN);
        if (url.protocol === 'https:' && SCHEDULE_LINK_HOSTS.has(url.hostname) && !url.username && !url.password) {
          return { text, url: url.href };
        }
      } catch {
        // Keep the label if the link is malformed.
      }
    }
    return { text };
  }

  function readLesson(node) {
    const [heading, ...details] = node.children;
    if (!heading) return null;
    const title = readLine(heading);
    if (!title.text) return null;
    const lines = details.flatMap((section) => {
      const rows = [...section.querySelectorAll(':scope > .inline-flex.items-center')];
      return (rows.length ? rows : [section]).map(readLine).filter((line) => line.text);
    });
    return { title, lines };
  }

  function parseSchedule(root, view) {
    const groupLabel = [...root.querySelectorAll('span')].find((node) => cleanText(node) === 'Группа:');
    const group = cleanText(groupLabel?.parentElement).slice(cleanText(groupLabel).length).trim();
    if (!group) throw Error('Guide group unavailable');

    const assessmentView = view === 'credits-practice' || view === 'exams';
    const sections = new Map();
    for (const day of root.querySelectorAll('time')) {
      const list = day.nextElementSibling;
      if (list?.tagName !== 'OL') continue;
      const slots = [];
      for (const entry of list.children) {
        const columns = [...(entry.firstElementChild?.children || [])];
        // Practices can omit the time column. Credits and exams use one lesson block per row.
        const hasTimeColumn = !assessmentView || columns[0]?.classList.contains('text-lg');
        const timeLabel = cleanText(hasTimeColumn ? columns.shift() : null);
        if (!assessmentView && !timeLabel) continue;
        const lessons = assessmentView ? columns : [...(columns[0]?.children || [])];
        const items = lessons.map(readLesson).filter(Boolean);
        if (items.length) slots.push({ time: timeLabel, lessons: items });
      }
      if (!slots.length) continue;
      const section = day.parentElement.parentElement;
      if (!sections.has(section)) sections.set(section, { title: cleanText(section.firstElementChild), days: [] });
      sections.get(section).days.push({ label: cleanText(day), slots });
    }
    return { group, sections: [...sections.values()] };
  }

  async function requestScheduleMarkup(message) {
    const response = await chrome.runtime.sendMessage(message);
    if (typeof response?.html !== 'string') throw Error('Guide schedule unavailable');
    // Leave the fetched HTML inert and copy only the extracted text and links into the theme.
    const template = document.createElement('template');
    template.innerHTML = response.html;
    return template.content;
  }

  async function loadSchedule(groupId, view) {
    const markup = await requestScheduleMarkup({ type: 'hui:read-schedule', groupId, view });
    return parseSchedule(markup, view);
  }

  async function loadScheduleCourses(groupId) {
    const results = await Promise.allSettled(SCHEDULE_VIEWS.map(async (view) => {
      const markup = await requestScheduleMarkup({ type: 'hui:read-schedule', groupId, view });
      return globalThis.__HUI_PARSER__.readCourseLinks(markup.querySelectorAll('a[href]'), GUIDE_ORIGIN, MOODLE_ORIGIN);
    }));
    const courses = new Map();
    let failedViews = 0;
    for (const result of results) {
      if (result.status === 'rejected') {
        failedViews++;
        continue;
      }
      for (const [id, course] of result.value) {
        if (!courses.has(id)) courses.set(id, course);
      }
    }
    if (failedViews === results.length) throw Error('Guide schedule unavailable');
    return { courses, failedViews };
  }

  async function loginGuide({ username, password }) {
    const response = await chrome.runtime.sendMessage({ type: 'hui:guide-login', username, password });
    return response?.ok === true;
  }

  async function findPersonalGroup() {
    const markup = await requestScheduleMarkup({ type: 'hui:read-personal-schedule' });
    let loginRequired = false;
    for (const anchor of markup.querySelectorAll('a[href]')) {
      let url;
      try {
        url = new URL(anchor.getAttribute('href'), GUIDE_ORIGIN);
      } catch {
        continue;
      }
      if (url.origin !== GUIDE_ORIGIN) continue;
      if (/^(?:\/index\.php)?\/login\/?$/.test(url.pathname)) loginRequired = true;
      if (/^мо[её] расписание$/i.test(cleanText(anchor))) {
        const groupId = getGroupId(url.href);
        if (groupId) return { groupId, loginRequired: false };
      }
    }
    return { groupId: '', loginRequired };
  }

  async function loadPersonalCourses() {
    const group = await findPersonalGroup();
    if (!group.groupId) return group;
    const result = await loadScheduleCourses(group.groupId);
    return { ...group, ...result };
  }

  globalThis.__HUI_SCHEDULE__ = { getGroupId, getScheduleUrl, loadSchedule, loadScheduleCourses, loadPersonalCourses, findPersonalGroup, loginGuide };
})();
