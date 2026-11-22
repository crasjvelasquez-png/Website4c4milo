import { onRequest, onRequestPost } from './functions/api/subscribe.js';
import { handleDownload, handleOrder, handleStripeWebhook } from './functions/api/store.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (/^\/unlock(?:\/|$)|^\/unlock-config\.json$/.test(url.pathname)) {
      return new Response(null, {status:302, headers:{Location:'/', 'Cache-Control':'no-store'}});
    }

    if (url.pathname === '/api/subscribe') {
      if (request.method === 'POST') return onRequestPost({ request, env });
      return onRequest({ request, env });
    }

    if (url.pathname === '/api/store/stripe-webhook') {
      return request.method === 'POST' ? handleStripeWebhook(request, env) : new Response(null, {status:405, headers:{Allow:'POST'}});
    }
    if (url.pathname === '/api/store/order' || url.pathname === '/api/store/download') {
      if (request.method !== 'GET') return new Response(null, {status:405, headers:{Allow:'GET'}});
      return url.pathname === '/api/store/order' ? handleOrder(request, env) : handleDownload(request, env);
    }

    return env.ASSETS.fetch(request);
  }
};
