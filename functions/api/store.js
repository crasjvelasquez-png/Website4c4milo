// Plugin store: Stripe payment check, download links and delivery email.
// Every route stays off (503) until all secrets and the R2 bucket binding exist.
import content from '../../content.json' with { type: 'json' };

const STRIPE_API = 'https://api.stripe.com/v1';
const BREVO_EMAIL_API = 'https://api.brevo.com/v3/smtp/email';
const SIGNATURE_TOLERANCE_SECONDS = 300;
const LINK_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
const MAX_DOWNLOADS = 5;
const MAX_WEBHOOK_BYTES = 1024 * 1024;
const SESSION_ID = /^cs_(test_|live_)?[A-Za-z0-9]{10,200}$/;
const encoder = new TextEncoder();

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});

export function storeCatalog(store = content.store) {
  if (!store || store.enabled !== true || !Array.isArray(store.products)) return null;
  const products = new Map(store.products.map(product => [product.id, product]));
  const offers = new Map();
  for (const product of store.products) if (product.stripePaymentLinkId) offers.set(product.stripePaymentLinkId, [product.id]);
  if (store.bundle?.stripePaymentLinkId) offers.set(store.bundle.stripePaymentLinkId, store.bundle.includes.filter(id => products.has(id)));
  return { store, products, offers };
}

function missingSetup(env) {
  return !env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET || !env.DOWNLOAD_SIGNING_SECRET ||
    !env.BREVO_API_KEY || !env.STORE_SENDER_EMAIL || !env.PLUGIN_FILES;
}

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromBase64url(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
const hmacKey = (secret, usage) => crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
const hexToBytes = hex => /^[0-9a-f]{64}$/i.test(hex) ? Uint8Array.from(hex.match(/../g), byte => parseInt(byte, 16)) : null;

// Stripe signs `${timestamp}.${raw body}` with HMAC-SHA256 and sends it as hex in the v1 field.
export async function verifyStripeSignature(rawBody, header, secret, now = Date.now() / 1000) {
  if (typeof header !== 'string' || !secret) return false;
  const parts = header.split(',').map(part => part.split('='));
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1]);
  if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const key = await hmacKey(secret, 'verify');
  const signed = encoder.encode(`${timestamp}.${rawBody}`);
  for (const [name, value] of parts) {
    const signature = name === 'v1' && hexToBytes(value);
    if (signature && await crypto.subtle.verify('HMAC', key, signature, signed)) return true;
  }
  return false;
}

export async function createDownloadToken(secret, sessionId, productId, expires) {
  const payload = base64url(encoder.encode(JSON.stringify({ s: sessionId, p: productId, e: expires })));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), encoder.encode(payload)));
  return `${payload}.${base64url(signature)}`;
}

export async function readDownloadToken(secret, token, now = Date.now() / 1000) {
  if (typeof token !== 'string' || token.length > 1024 || !/^[\w-]+\.[\w-]+$/.test(token)) return null;
  const [payload, signature] = token.split('.');
  try {
    if (!await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), fromBase64url(signature), encoder.encode(payload))) return null;
    const data = JSON.parse(new TextDecoder().decode(fromBase64url(payload)));
    if (!SESSION_ID.test(data?.s) || typeof data.p !== 'string' || !Number.isInteger(data.e) || data.e < now) return null;
    return { sessionId: data.s, productId: data.p, expires: data.e };
  } catch { return null; }
}

const maskEmail = email => {
  const [name, domain] = String(email).split('@');
  return name && domain ? `${name[0]}***@${domain}` : '';
};

// Products come only from Stripe's own record of which payment link was paid.
async function paidOrder(session, catalog, env, origin) {
  if (!session || session.object !== 'checkout.session' || session.payment_status !== 'paid') return null;
  const productIds = catalog.offers.get(session.payment_link) ?? [];
  if (!productIds.length || !Number.isInteger(session.created)) return null;
  const expires = session.created + LINK_LIFETIME_SECONDS;
  const items = await Promise.all(productIds.map(async id => ({
    id,
    name: catalog.products.get(id).name,
    url: `${origin}/api/store/download?t=${await createDownloadToken(env.DOWNLOAD_SIGNING_SECRET, session.id, id, expires)}`
  })));
  return { email: session.customer_details?.email ?? '', expires, items };
}

async function fetchSession(sessionId, env) {
  const response = await fetch(`${STRIPE_API}/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }
  });
  if (response.status === 404) return { missing: true };
  if (!response.ok) { console.error('Stripe session lookup failed', { status: response.status }); return null; }
  return { session: await response.json() };
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sendDownloadEmail(order, catalog, env) {
  const brand = catalog.store.brand || 'c4milo';
  const support = catalog.store.supportEmail;
  const lines = order.items.map(item => `${item.name}: ${item.url}`).join('\n');
  const response = await fetch(BREVO_EMAIL_API, {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: env.STORE_SENDER_EMAIL, name: brand },
      to: [{ email: order.email }],
      ...(support ? { replyTo: { email: support } } : {}),
      subject: `Your ${brand} download`,
      textContent: `Thanks for your order.\n\n${lines}\n\nLinks work for 30 days, up to ${MAX_DOWNLOADS} downloads each.${support ? `\nTrouble installing? Email ${support}` : ''}`,
      htmlContent: `<p>Thanks for your order.</p><ul>${order.items.map(item => `<li><a href="${escapeHtml(item.url)}">Download ${escapeHtml(item.name)}</a></li>`).join('')}</ul><p>Links work for 30 days, up to ${MAX_DOWNLOADS} downloads each.</p>${support ? `<p>Trouble installing? Email <a href="mailto:${escapeHtml(support)}">${escapeHtml(support)}</a></p>` : ''}`
    })
  });
  if (!response.ok) console.error('Brevo delivery email rejected', { status: response.status });
  return response.ok;
}

export async function handleStripeWebhook(request, env, catalog = storeCatalog()) {
  if (!catalog) return json({ ok: false }, 404);
  if (missingSetup(env)) return json({ ok: false, code: 'store_not_configured' }, 503);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_WEBHOOK_BYTES) return json({ ok: false }, 413);
  const raw = await request.text();
  if (encoder.encode(raw).byteLength > MAX_WEBHOOK_BYTES) return json({ ok: false }, 413);
  if (!await verifyStripeSignature(raw, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET)) return json({ ok: false }, 400);

  let event;
  try { event = JSON.parse(raw); } catch { return json({ ok: false }, 400); }
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event?.type)) return json({ ok: true });
  const session = event.data?.object;
  if (!SESSION_ID.test(session?.id ?? '')) return json({ ok: true });

  const order = await paidOrder(session, catalog, env, new URL(request.url).origin);
  if (!order) return json({ ok: true });
  if (!order.email) { console.error('Paid order without an email', { session: session.id }); return json({ ok: true }); }

  // Stripe can deliver the same event more than once; one email per order.
  const marker = `orders/${session.id}.sent`;
  if (await env.PLUGIN_FILES.head(marker)) return json({ ok: true });
  if (!await sendDownloadEmail(order, catalog, env)) return json({ ok: false }, 502);
  await env.PLUGIN_FILES.put(marker, new Date().toISOString());
  return json({ ok: true });
}

export async function handleOrder(request, env, catalog = storeCatalog()) {
  if (!catalog) return json({ ok: false }, 404);
  if (missingSetup(env)) return json({ ok: false, code: 'store_not_configured' }, 503);
  const sessionId = new URL(request.url).searchParams.get('session_id') ?? '';
  if (!SESSION_ID.test(sessionId)) return json({ ok: false, code: 'not_found' }, 404);
  const result = await fetchSession(sessionId, env);
  if (!result) return json({ ok: false, code: 'unavailable' }, 502);
  if (result.missing) return json({ ok: false, code: 'not_found' }, 404);
  const session = result.session;
  if (session.payment_status !== 'paid') return json({ ok: false, code: session.status === 'expired' ? 'not_found' : 'pending' }, session.status === 'expired' ? 404 : 202);
  const order = await paidOrder(session, catalog, env, new URL(request.url).origin);
  if (!order) return json({ ok: false, code: 'not_found' }, 404);
  if (order.expires < Date.now() / 1000) return json({ ok: false, code: 'expired' }, 410);
  return json({ ok: true, email: maskEmail(order.email), items: order.items.map(({ id, name, url }) => ({ id, name, url: new URL(url).pathname + new URL(url).search })) });
}

export async function handleDownload(request, env, catalog = storeCatalog()) {
  if (!catalog) return json({ ok: false }, 404);
  if (missingSetup(env)) return json({ ok: false, code: 'store_not_configured' }, 503);
  const token = await readDownloadToken(env.DOWNLOAD_SIGNING_SECRET, new URL(request.url).searchParams.get('t'));
  const product = token && catalog.products.get(token.productId);
  if (!product) return new Response('This download link has expired or is not valid. Email for a new one.', { status: 410, headers: { 'Cache-Control': 'no-store' } });

  const counterKey = `downloads/${token.sessionId}/${product.id}`;
  const counter = await env.PLUGIN_FILES.get(counterKey);
  const used = counter ? Number(await counter.text()) || 0 : 0;
  if (used >= MAX_DOWNLOADS) return new Response('This link has reached its download limit. Email for a new one.', { status: 429, headers: { 'Cache-Control': 'no-store' } });

  // The file key comes from content.json, never from the visitor.
  const file = await env.PLUGIN_FILES.get(`files/${product.file}`);
  if (!file) { console.error('Store file missing from bucket', { file: product.file }); return new Response('Download unavailable right now. Please try again later.', { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
  await env.PLUGIN_FILES.put(counterKey, String(used + 1));
  return new Response(file.body, {
    headers: {
      'Content-Type': file.httpMetadata?.contentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${product.file}"`,
      'Content-Length': String(file.size),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
