const MOODLE_ORIGIN = 'https://moodle.herzen.spb.ru';
const GUIDE_ORIGIN = 'https://guide.herzen.spb.ru';
const SCHEDULE_VIEWS = new Set(['classes', 'by-dates', 'credits-practice', 'exams']);
const GUIDE_TIMEOUT_MS = 12000;
const GUIDE_LOGIN_TIMEOUT_MS = 8000;

function decodeHtmlEntities(text) {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|quot|apos|lt|gt|amp);/gi, (match, dec, hex) => {
    if (dec) return String.fromCodePoint(Number(dec));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    switch (match.toLowerCase()) {
      case '&quot;': return '"';
      case '&apos;': return "'";
      case '&lt;': return '<';
      case '&gt;': return '>';
      case '&amp;': return '&';
      default: return match;
    }
  });
}

function extractLivewireLoginData(html) {
  const csrfMatch =
    html.match(/\bdata-csrf=(["'])([^"']+)\1/i) ||
    html.match(/<meta[^>]+name=["']csrf-token["'][^>]+content=(["'])([^"']+)\1/i) ||
    html.match(/<meta[^>]+content=(["'])([^"']+)\1[^>]+name=["']csrf-token["']/i);
  const csrf = csrfMatch ? decodeHtmlEntities(csrfMatch[2]) : '';

  const updateMatch = html.match(/\bdata-update-uri=(["'])([^"']+)\1/i);
  const moduleMatch = html.match(/\bdata-module-url=(["'])([^"']+)\1/i);
  const rawUpdateUri = updateMatch
    ? decodeHtmlEntities(updateMatch[2])
    : moduleMatch
      ? `${decodeHtmlEntities(moduleMatch[2]).replace(/\/+$/, '')}/update`
      : '';

  let updateUrl = null;
  if (rawUpdateUri) {
    try {
      const parsedUrl = new URL(rawUpdateUri, GUIDE_ORIGIN);
      if (parsedUrl.origin === GUIDE_ORIGIN) updateUrl = parsedUrl;
    } catch {
      updateUrl = null;
    }
  }

  let snapshot = '';
  for (const match of html.matchAll(/\bwire:snapshot=(["'])([\s\S]*?)\1/g)) {
    const candidate = decodeHtmlEntities(match[2]);
    try {
      const parsed = JSON.parse(candidate);
      if (parsed?.memo?.name === 'login') {
        snapshot = candidate;
        break;
      }
    } catch {
      // Ignore malformed snapshots.
    }
  }

  return { csrf, updateUrl, snapshot };
}

async function loginGuide(username, password) {
  const loginUrl = new URL('/login', GUIDE_ORIGIN);
  const pageResponse = await fetch(loginUrl, {
    credentials: 'include',
    cache: 'no-store',
    redirect: 'follow',
    signal: AbortSignal.timeout(GUIDE_LOGIN_TIMEOUT_MS)
  });
  if (!pageResponse.ok) return { ok: false };

  const finalPageUrl = new URL(pageResponse.url);
  if (finalPageUrl.origin !== GUIDE_ORIGIN) return { ok: false };
  if (finalPageUrl.pathname !== '/login') return { ok: true, alreadyLoggedIn: true };

  const html = await pageResponse.text();
  const { csrf, updateUrl, snapshot } = extractLivewireLoginData(html);
  if (!csrf || !updateUrl || !snapshot) return { ok: false };

  const updateResponse = await fetch(updateUrl, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'follow',
    headers: {
      'Content-Type': 'application/json',
      'X-Livewire': '1'
    },
    body: JSON.stringify({
      _token: csrf,
      components: [
        {
          snapshot,
          updates: { username, password },
          calls: [{ method: 'login', params: [], metadata: {} }]
        }
      ]
    }),
    signal: AbortSignal.timeout(GUIDE_LOGIN_TIMEOUT_MS)
  });
  if (!updateResponse.ok) return { ok: false };

  const finalUpdateUrl = new URL(updateResponse.url);
  if (updateResponse.redirected && finalUpdateUrl.origin === GUIDE_ORIGIN && finalUpdateUrl.pathname !== '/login') {
    return { ok: true };
  }

  const data = await updateResponse.json();
  const component = data?.components?.[0];
  return { ok: Boolean(component?.effects?.redirect) };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.origin !== MOODLE_ORIGIN) return;

  if (message?.type === 'hui:guide-login') {
    const username = typeof message.username === 'string' ? message.username.trim() : '';
    const password = typeof message.password === 'string' ? message.password : '';
    if (!username || !password) {
      respond({ ok: false });
      return;
    }
    loginGuide(username, password)
      .then((result) => respond(result), () => respond({ ok: false }));
    return true;
  }

  let path;
  let credentials = 'omit';
  if (message?.type === 'hui:read-personal-schedule') {
    path = '/schedule';
    credentials = 'include';
  } else if (message?.type === 'hui:read-schedule') {
    if (typeof message.groupId !== 'string' || !/^[1-9]\d{0,8}$/.test(message.groupId) || !SCHEDULE_VIEWS.has(message.view)) {
      respond({ error: true });
      return;
    }
    path = `/schedule/${message.groupId}/${message.view}`;
  } else {
    return;
  }

  const url = new URL(path, GUIDE_ORIGIN);
  fetch(url, {
    credentials,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(GUIDE_TIMEOUT_MS)
  })
    .then((response) => {
      if (!response.ok) throw Error('Guide schedule unavailable');
      return response.text();
    })
    .then((html) => respond({ html }), () => respond({ error: true }));
  return true;
});
