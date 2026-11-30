# Plugin store setup

The store page (`/shop.html`) is built from the `store` block in `content.json`.

Each plugin starts as a folded card (name, short line, price, small screenshot); tapping it opens features and Buy, one card at a time. "Explore the controls" opens the full-size plugin window with numbered labels. The labels come from each product's `hotspots` list: `x` and `y` are percent positions on the screenshot (0 = left/top, 100 = right/bottom), `label` is the control name (32 characters max) and `text` says what it does (140 max). Remove `hotspots` to drop the viewer for that plugin; the screenshot then links to the full-size image. If a screenshot changes, recheck the positions.
Buy buttons read "Coming soon" until a product has a `checkoutUrl`.
Paid delivery code lives in `functions/api/store.js` and is off (503) until every item below exists.

## How a sale works

1. Buyer taps Buy and pays on a Stripe Payment Link.
2. Stripe redirects to `/shop-thanks.html?session_id=...`; the page asks `/api/store/order`, which checks the session with Stripe and shows download links.
3. Stripe also calls `/api/store/stripe-webhook`; the Worker checks the signature and paid status, then emails the links through Brevo once per order.
4. Links (`/api/store/download?t=...`) are signed, last 30 days from purchase and allow 5 downloads per product. Files stream from a private R2 bucket.

## Steps (each one is yours to approve and run)

1. **Files.** Create a private R2 bucket (for example `3verything-plugins`). Upload each installer under `files/`, named as in `content.json` (`files/less.zip`, `files/lessroom.zip`, `files/levelrider.zip`, `files/ringchain.zip`). Keep public access off.
2. **Bucket binding.** Add to `wrangler.jsonc`, only after the bucket exists:
   `"r2_buckets": [{ "binding": "PLUGIN_FILES", "bucket_name": "3verything-plugins" }]`
3. **Stripe Payment Links.** One per plugin plus one for the bundle. In each link, set "After payment" to redirect to
   `https://c4milo.com/shop-thanks.html?session_id={CHECKOUT_SESSION_ID}`.
   Copy each link's URL into `checkoutUrl` and its id (`plink_...`) into `stripePaymentLinkId` in `content.json`.
4. **Stripe webhook.** Add an endpoint `https://c4milo.com/api/store/stripe-webhook` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
5. **Secrets** (with `wrangler secret put`, never in files):
   - `STRIPE_SECRET_KEY`: a restricted key with read access to Checkout Sessions is enough
   - `STRIPE_WEBHOOK_SECRET`: the webhook's `whsec_...` signing secret
   - `DOWNLOAD_SIGNING_SECRET`: a long random string; changing it cancels every existing link
   - `STORE_SENDER_EMAIL`: a sender verified in Brevo, for example `info@c4milo.com`
   - `BREVO_API_KEY` is already used by the signup form
6. **Test mode first.** Use Stripe test links and a test card, check the email and the download, then switch to live links.
7. Rebuild and deploy.

## Limits to know

- The 5-download counter is stored in R2 and is not atomic; two downloads at the same instant can both count as one.
- Some email security scanners open links to check them, which can use up a download. If buyers report "limit reached" early, raise `MAX_DOWNLOADS` in `functions/api/store.js` or send a fresh link.
- Anyone holding a buyer's link can download until it expires or runs out. Send a fresh link by email if one leaks.
- Plugins should be signed and notarized with an Apple Developer ID before selling, or Macs block them.
- Only Apple Silicon builds exist right now (checked with `lipo`). Minimum macOS: Less 15, LessRoom 11, LevelRider 11, RingChain 12.
