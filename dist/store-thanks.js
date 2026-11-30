const SESSION_ID_RE = /^cs_[A-Za-z0-9_]+$/;
const DOWNLOAD_PREFIX = '/api/store/download?t=';
const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 2000;

function fallbackMessage() {
  return 'Your download link is on its way to your email. Allow up to 10 minutes, and check your spam folder.';
}

function isValidItem(item) {
  return Boolean(
    item
    && typeof item === 'object'
    && typeof item.name === 'string'
    && item.name.trim()
    && typeof item.url === 'string'
    && item.url.startsWith(DOWNLOAD_PREFIX)
    && item.url.length > DOWNLOAD_PREFIX.length
  );
}

export async function mountStoreThanks(
  root,
  {
    search = typeof location !== 'undefined' ? location.search : '',
    fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
    doc = root?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
  } = {}
) {
  if (!root || !doc) return;
  const statusEl = root.querySelector('[data-thanks-status]') ?? root.querySelector('[role="status"]');
  const listEl = root.querySelector('[data-downloads]');
  const showFallback = () => {
    if (statusEl) statusEl.textContent = fallbackMessage();
    if (listEl) listEl.replaceChildren();
  };
  const showNoSession = () => {
    const headingEl = root.querySelector('#thanks-heading') ?? root.querySelector('h1');
    if (headingEl) headingEl.textContent = 'Your downloads';
    if (statusEl) {
      const link = doc.createElement('a');
      link.setAttribute('href', '/shop.html');
      link.textContent = 'See the plugins';
      statusEl.textContent = 'Download links arrive by email after checkout. ';
      statusEl.appendChild(link);
    }
    if (listEl) listEl.replaceChildren();
  };

  const sessionId = new URLSearchParams(search).get('session_id') ?? '';
  if (!SESSION_ID_RE.test(sessionId)) {
    showNoSession();
    return;
  }
  if (typeof fetchImpl !== 'function') {
    showFallback();
    return;
  }

  const endpoint = `/api/store/order?session_id=${encodeURIComponent(sessionId)}`;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let response;
    let data;
    try {
      response = await fetchImpl(endpoint, { headers: { Accept: 'application/json' } });
      data = await response.json();
    } catch {
      showFallback();
      return;
    }

    if (response.status === 202 && data && data.ok === false && data.code === 'pending') {
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      showFallback();
      return;
    }

    if (response.status === 200 && data && data.ok === true && typeof data.email === 'string' && data.email.trim() && Array.isArray(data.items)) {
      const validItems = data.items.filter(isValidItem);
      if (!validItems.length) {
        showFallback();
        return;
      }
      if (statusEl) {
        statusEl.textContent = `Your downloads are ready. A copy went to ${data.email}. Links work for 30 days, up to 5 downloads each.`;
      }
      if (listEl) {
        const nodes = validItems.map(item => {
          const li = doc.createElement('li');
          const a = doc.createElement('a');
          a.setAttribute('href', item.url);
          a.setAttribute('download', '');
          a.textContent = `Download ${item.name}`;
          li.appendChild(a);
          return li;
        });
        listEl.replaceChildren(...nodes);
      }
      return;
    }

    showFallback();
    return;
  }
}

if (typeof document !== 'undefined') {
  const root = document.querySelector('[data-store-thanks]');
  if (root) mountStoreThanks(root);
}
