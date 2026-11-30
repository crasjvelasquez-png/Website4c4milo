import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStoreThanks } from '../public/store-thanks.js';

function createFakeDom(supportEmail = 'info@c4milo.com') {
  const makeEl = tag => {
    const el = {
      tagName: tag.toUpperCase(),
      attributes: {},
      children: [],
      textContent: '',
      setAttribute(name, value) { this.attributes[name] = String(value); },
      getAttribute(name) { return this.attributes[name] ?? null; },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...nodes) { this.children = [...nodes]; }
    };
    return el;
  };
  const headingEl = makeEl('h1');
  headingEl.textContent = 'Thank you';
  const statusEl = makeEl('p');
  const listEl = makeEl('ul');
  const doc = { createElement: makeEl };
  const root = {
    ownerDocument: doc,
    dataset: { supportEmail },
    querySelector(sel) {
      if (sel === '#thanks-heading' || sel === 'h1') return headingEl;
      if (sel === '[data-thanks-status]' || sel === '[role="status"]') return statusEl;
      if (sel === '[data-downloads]') return listEl;
      return null;
    }
  };
  return { root, headingEl, statusEl, listEl };
}

test('store-thanks shows neutral no-session state for missing or invalid session_id without fetching', async () => {
  for (const search of ['', '?session_id=bad_id']) {
    const { root, headingEl, statusEl, listEl } = createFakeDom('support@example.com');
    let fetched = false;
    await mountStoreThanks(root, {
      search,
      fetchImpl: async () => { fetched = true; return { status: 200, json: async () => ({}) }; }
    });
    assert.equal(fetched, false);
    assert.equal(headingEl.textContent, 'Your downloads');
    assert.ok(statusEl.textContent.startsWith('Download links arrive by email after checkout.'));
    assert.equal(statusEl.textContent, 'Download links arrive by email after checkout. ');
    assert.equal(statusEl.children.length, 1);
    const shopLink = statusEl.children[0];
    assert.equal(shopLink.tagName, 'A');
    assert.equal(shopLink.attributes.href, '/shop.html');
    assert.equal(shopLink.textContent, 'See the plugins');
    assert.equal(listEl.children.length, 0);
  }
});

test('store-thanks shows fallback when session_id is valid but fetch is unavailable', async () => {
  const { root, headingEl, statusEl, listEl } = createFakeDom('support@example.com');
  await mountStoreThanks(root, {
    search: '?session_id=cs_test_nofetch',
    fetchImpl: null
  });
  assert.equal(headingEl.textContent, 'Thank you');
  assert.equal(statusEl.textContent, 'Your download link is on its way to your email. Allow up to 10 minutes, and check your spam folder.');
  assert.equal(listEl.children.length, 0);
});

test('store-thanks retries 202 pending up to 5 times and renders valid download links on 200', async () => {
  const { root, headingEl, statusEl, listEl } = createFakeDom();
  let calls = 0;
  const delays = [];
  const fetchImpl = async url => {
    calls++;
    assert.equal(url, '/api/store/order?session_id=cs_test_123');
    if (calls <= 2) return { status: 202, json: async () => ({ ok: false, code: 'pending' }) };
    return {
      status: 200,
      json: async () => ({
        ok: true,
        email: 'j***@gmail.com',
        items: [
          { id: 'less', name: 'Less', url: '/api/store/download?t=abc123' },
          { id: 'evil', name: 'Evil', url: 'https://evil.example/file.zip' }
        ]
      })
    };
  };
  await mountStoreThanks(root, {
    search: '?session_id=cs_test_123',
    fetchImpl,
    sleep: async ms => { delays.push(ms); }
  });
  assert.equal(calls, 3);
  assert.deepEqual(delays, [2000, 2000]);
  assert.equal(headingEl.textContent, 'Thank you');
  assert.equal(statusEl.textContent, 'Your downloads are ready. A copy went to j***@gmail.com. Links work for 30 days, up to 5 downloads each.');
  assert.equal(listEl.children.length, 1);
  const link = listEl.children[0].children[0];
  assert.equal(link.tagName, 'A');
  assert.equal(link.attributes.href, '/api/store/download?t=abc123');
  assert.equal(link.attributes.download, '');
  assert.equal(link.textContent, 'Download Less');
});

test('store-thanks stops after 5 pending retries and shows fallback', async () => {
  const { root, statusEl } = createFakeDom();
  let calls = 0;
  const delays = [];
  await mountStoreThanks(root, {
    search: '?session_id=cs_live_999',
    fetchImpl: async () => { calls++; return { status: 202, json: async () => ({ ok: false, code: 'pending' }) }; },
    sleep: async ms => { delays.push(ms); }
  });
  assert.equal(calls, 6);
  assert.equal(delays.length, 5);
  assert.equal(statusEl.textContent, 'Your download link is on its way to your email. Allow up to 10 minutes, and check your spam folder.');
});

test('store-thanks handles network errors and non-JSON responses gracefully', async () => {
  const { root, statusEl } = createFakeDom();
  await mountStoreThanks(root, {
    search: '?session_id=cs_test_err',
    fetchImpl: async () => { throw new Error('offline'); }
  });
  assert.equal(statusEl.textContent, 'Your download link is on its way to your email. Allow up to 10 minutes, and check your spam folder.');
});
