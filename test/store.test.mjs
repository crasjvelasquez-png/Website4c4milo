import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import worker from '../worker.js';
import {
  storeCatalog, verifyStripeSignature, createDownloadToken, readDownloadToken,
  handleStripeWebhook, handleOrder, handleDownload
} from '../functions/api/store.js';

const catalog = storeCatalog({
  enabled: true, brand: '3verything', supportEmail: 'info@c4milo.com',
  products: [
    { id: 'less', name: 'Less', file: 'less.zip', stripePaymentLinkId: 'plink_less' },
    { id: 'ringchain', name: 'RingChain', file: 'ringchain.zip', stripePaymentLinkId: 'plink_ring' }
  ],
  bundle: { includes: ['less', 'ringchain'], stripePaymentLinkId: 'plink_all' }
});

function fakeBucket(files = {}) {
  const objects = new Map(Object.entries(files));
  return {
    objects,
    async head(key) { return objects.has(key) ? { key } : null; },
    async get(key) {
      if (!objects.has(key)) return null;
      const value = objects.get(key);
      return { body: value, size: String(value).length, httpMetadata: { contentType: 'application/zip' }, text: async () => String(value) };
    },
    async put(key, value) { objects.set(key, String(value)); }
  };
}
const env = (bucket = fakeBucket()) => ({
  STRIPE_SECRET_KEY: 'sk_test_only', STRIPE_WEBHOOK_SECRET: 'whsec_test_only', DOWNLOAD_SIGNING_SECRET: 'signing-test-only',
  BREVO_API_KEY: 'brevo-test-only', STORE_SENDER_EMAIL: 'info@c4milo.com', PLUGIN_FILES: bucket
});
const now = () => Math.floor(Date.now() / 1000);
const session = (overrides = {}) => ({
  id: 'cs_test_a1b2c3d4e5f6g7', object: 'checkout.session', payment_status: 'paid', status: 'complete',
  payment_link: 'plink_less', created: now(), customer_details: { email: 'buyer@example.com' }, ...overrides
});
function signedWebhook(event, secret = 'whsec_test_only', timestamp = now()) {
  const body = JSON.stringify(event);
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return new Request('https://c4milo.com/api/store/stripe-webhook', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${timestamp},v1=${signature}` }, body
  });
}
const completed = s => ({ type: 'checkout.session.completed', data: { object: s } });

test('Stripe signatures are checked against the raw body and timestamp', async () => {
  const body = '{"a":1}';
  const t = now();
  const good = createHmac('sha256', 'whsec_x').update(`${t}.${body}`).digest('hex');
  assert.equal(await verifyStripeSignature(body, `t=${t},v0=zz,v1=${good}`, 'whsec_x'), true);
  assert.equal(await verifyStripeSignature(body + ' ', `t=${t},v1=${good}`, 'whsec_x'), false);
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${good}`, 'whsec_other'), false);
  const old = t - 600;
  const oldSig = createHmac('sha256', 'whsec_x').update(`${old}.${body}`).digest('hex');
  assert.equal(await verifyStripeSignature(body, `t=${old},v1=${oldSig}`, 'whsec_x'), false);
  assert.equal(await verifyStripeSignature(body, undefined, 'whsec_x'), false);
});

test('download tokens reject tampering and expiry', async () => {
  const token = await createDownloadToken('k', 'cs_test_a1b2c3d4e5f6g7', 'less', now() + 60);
  assert.deepEqual((await readDownloadToken('k', token)).productId, 'less');
  assert.equal(await readDownloadToken('other', token), null);
  const [payload, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ s: 'cs_test_a1b2c3d4e5f6g7', p: 'ringchain', e: now() + 60 })).toString('base64url');
  assert.equal(await readDownloadToken('k', `${forged}.${sig}`), null);
  assert.equal(await readDownloadToken('k', await createDownloadToken('k', 'cs_test_a1b2c3d4e5f6g7', 'less', now() - 1)), null);
  assert.equal(await readDownloadToken('k', `${payload}`), null);
});

test('store routes stay off until every secret and the bucket exist', async () => {
  for (const path of ['/api/store/order?session_id=cs_test_a1b2c3d4e5f6g7', '/api/store/download?t=x.y']) {
    const response = await (path.includes('order') ? handleOrder : handleDownload)(new Request(`https://c4milo.com${path}`), { STRIPE_SECRET_KEY: 'sk' }, catalog);
    assert.equal(response.status, 503);
  }
  assert.equal((await handleStripeWebhook(signedWebhook(completed(session())), {}, catalog)).status, 503);
  assert.equal((await handleOrder(new Request('https://c4milo.com/api/store/order'), env(), null)).status, 404);
});

test('the Worker routes store paths and refuses the wrong method', async () => {
  assert.equal((await worker.fetch(new Request('https://c4milo.com/api/store/stripe-webhook'), {})).status, 405);
  assert.equal((await worker.fetch(new Request('https://c4milo.com/api/store/order', { method: 'POST' }), {})).status, 405);
});

test('a forged or unsigned webhook sends nothing', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  assert.equal((await handleStripeWebhook(signedWebhook(completed(session()), 'whsec_wrong'), env(), catalog)).status, 400);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('a paid webhook emails links once, even when Stripe retries', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { sent.push({ url, body: JSON.parse(options.body) }); return new Response('{}', { status: 201 }); });
  const bucket = fakeBucket();
  const event = completed(session({ payment_link: 'plink_all' }));
  assert.equal((await handleStripeWebhook(signedWebhook(event), env(bucket), catalog)).status, 200);
  assert.equal((await handleStripeWebhook(signedWebhook(event), env(bucket), catalog)).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.deepEqual(sent[0].body.to, [{ email: 'buyer@example.com' }]);
  assert.match(sent[0].body.textContent, /Less: https:\/\/c4milo\.com\/api\/store\/download\?t=/);
  assert.match(sent[0].body.textContent, /RingChain: /);
});

test('unpaid sessions and unknown payment links send nothing', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  for (const s of [session({ payment_status: 'unpaid' }), session({ payment_link: 'plink_unknown' })]) {
    assert.equal((await handleStripeWebhook(signedWebhook(completed(s)), env(), catalog)).status, 200);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('a failed email is retried by Stripe and not marked as sent', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 500 }));
  const bucket = fakeBucket();
  assert.equal((await handleStripeWebhook(signedWebhook(completed(session())), env(bucket), catalog)).status, 502);
  assert.equal(bucket.objects.size, 0);
});

test('the thanks page order lookup uses Stripe and returns masked email and same-site links', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { calls.push({ url, options }); return new Response(JSON.stringify(session())); });
  const response = await handleOrder(new Request('https://c4milo.com/api/store/order?session_id=cs_test_a1b2c3d4e5f6g7'), env(), catalog);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(calls[0].url, 'https://api.stripe.com/v1/checkout/sessions/cs_test_a1b2c3d4e5f6g7');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer sk_test_only');
  assert.equal(body.email, 'b***@example.com');
  assert.deepEqual(body.items.map(item => item.id), ['less']);
  assert.match(body.items[0].url, /^\/api\/store\/download\?t=[\w-]+\.[\w-]+$/);
});

test('order lookup: pending, unknown and malformed sessions', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(session({ payment_status: 'unpaid' }))));
  assert.equal((await handleOrder(new Request('https://c4milo.com/api/store/order?session_id=cs_test_a1b2c3d4e5f6g7'), env(), catalog)).status, 202);
  assert.equal((await handleOrder(new Request('https://c4milo.com/api/store/order?session_id=../../x'), env(), catalog)).status, 404);
});

test('downloads stream the configured file and stop after five', async () => {
  const bucket = fakeBucket({ 'files/less.zip': 'ZIPDATA' });
  const token = await createDownloadToken('signing-test-only', 'cs_test_a1b2c3d4e5f6g7', 'less', now() + 60);
  const get = () => handleDownload(new Request(`https://c4milo.com/api/store/download?t=${token}`), env(bucket), catalog);
  for (let i = 0; i < 5; i++) {
    const response = await get();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="less.zip"');
  }
  assert.equal((await get()).status, 429);
  assert.equal((await handleDownload(new Request('https://c4milo.com/api/store/download?t=bad.token'), env(bucket), catalog)).status, 410);
});
