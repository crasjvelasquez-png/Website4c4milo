export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function externalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function assetUrl(value) {
  // Assets are relative to the public assets folder, never arbitrary file paths.
  return typeof value === 'string' && /^\/assets\/[\w/.-]+$/.test(value) && !value.split('/').includes('..') ? value : '';
}

export function embedUrl(provider, value) {
  const valid = externalUrl(value);
  if (!valid) return '';
  const url = new URL(valid);
  if (provider === 'spotify' && url.hostname === 'open.spotify.com' && /^\/embed\/(album|track|playlist|artist)\/[A-Za-z0-9]+\/?$/.test(url.pathname)) {
    url.searchParams.delete('autoplay');
    return url.href;
  }
  if (provider === 'soundcloud' && url.hostname === 'w.soundcloud.com' && url.pathname === '/player/') {
    const target = externalUrl(url.searchParams.get('url'));
    if (!target || !['soundcloud.com', 'api.soundcloud.com'].includes(new URL(target).hostname)) return '';
    url.searchParams.set('auto_play', 'false');
    return url.href;
  }
  if (provider === 'youtube' && ['www.youtube-nocookie.com', 'www.youtube.com'].includes(url.hostname) && /^\/embed\/[\w-]{11}$/.test(url.pathname)) {
    url.hostname = 'www.youtube-nocookie.com';
    url.searchParams.delete('autoplay');
    return url.href;
  }
  return '';
}

export function validateContent(content) {
  if (!content || typeof content !== 'object' || typeof content.artist?.name !== 'string' || !content.artist.name.trim() || !Array.isArray(content.releases) || !Array.isArray(content.links)) throw new Error('Content needs artist.name, releases and links.');
  function checkAsset(path, label) {
    if (path && !assetUrl(path)) throw new Error(`${label} must be a /assets/ file path without spaces or parent-directory segments.`);
  }
  function checkLinks(links, label) {
    if (!Array.isArray(links)) throw new Error(`${label} must be an array of links.`);
    for (const link of links) {
      if (!link || typeof link.label !== 'string' || !link.label.trim()) throw new Error(`${label}: every link needs a label.`);
      if (link.kind !== undefined && !['release', 'search'].includes(link.kind)) throw new Error(`${label}: ${link.label} kind must be release or search.`);
      if (link.url && !externalUrl(link.url)) throw new Error(`${label}: ${link.label} needs a full https:// URL, or an empty URL for a placeholder.`);
    }
  }
  checkAsset(content.artist.photo, 'artist.photo');
  checkAsset(content.upcomingRelease?.cover, 'upcomingRelease.cover');
  checkAsset(content.upcomingRelease?.audio, 'upcomingRelease.audio');
  if (content.upcomingRelease?.audio && !/\.mp3$/i.test(content.upcomingRelease.audio)) throw new Error('upcomingRelease.audio needs a local MP3 file.');
  if (content.upcomingRelease?.downloadUrl && !externalUrl(content.upcomingRelease.downloadUrl)) throw new Error('upcomingRelease.downloadUrl needs a full https:// URL.');
  checkLinks(content.links, 'links');
  const ids = new Set();
  for (const release of content.releases) {
    if (!release || typeof release.id !== 'string' || !release.id.trim() || typeof release.title !== 'string' || !release.title.trim() || ids.has(release.id)) throw new Error('Every release needs a unique id and title.');
    checkAsset(release.artwork, `releases.${release.id}.artwork`);
    if (release.audio) {
      checkAsset(release.audio.src, `releases.${release.id}.audio.src`);
      if (!/\.(mp3|wav|m4a|ogg)$/i.test(release.audio.src ?? '')) throw new Error(`releases.${release.id}.audio.src needs a local MP3, WAV, M4A or OGG file.`);
      for (const key of ['fadeIn','fadeOut']) if (release.audio[key] !== undefined && (!Number.isFinite(release.audio[key]) || release.audio[key] < 0 || release.audio[key] > 5)) throw new Error(`audio.${key} must be between 0 and 5 seconds.`);
    }
    if (release.artworkOptional !== undefined && typeof release.artworkOptional !== 'boolean') throw new Error(`releases.${release.id}.artworkOptional must be true or false.`);
    if (release.date && (!/^\d{4}-\d{2}-\d{2}$/.test(release.date) || Number.isNaN(Date.parse(`${release.date}T00:00:00Z`)))) throw new Error(`releases.${release.id}.date must be YYYY-MM-DD.`);
    checkLinks(release.links ?? [], `releases.${release.id}.links`);
    if (release.embed?.url && !embedUrl(release.embed.provider, release.embed.url)) throw new Error(`Unsupported embed URL for ${release.id}. Use the provider's iframe src URL.`);
    ids.add(release.id);
  }
  if (content.releases.length && !ids.has(content.featuredReleaseId)) throw new Error('featuredReleaseId must match a release id.');
  if (content.portfolio !== undefined) {
    if (!Array.isArray(content.portfolio.projects) || content.portfolio.projects.length < 1 || content.portfolio.projects.length > 15) throw new Error('portfolio.projects must contain between 1 and 15 projects.');
    const projectIds = new Set();
    for (const project of content.portfolio.projects) {
      if (!project || typeof project.id !== 'string' || !project.id.trim() || projectIds.has(project.id) || typeof project.title !== 'string' || !project.title.trim()) throw new Error('Every portfolio project needs a unique id and title.');
      for (const field of ['artist', 'contribution']) if (typeof project[field] !== 'string' || !project[field].trim()) throw new Error(`portfolio.${project.id}.${field} must be a non-empty string.`);
      checkAsset(project.artwork, `portfolio.${project.id}.artwork`);
      checkAsset(project.audio?.before, `portfolio.${project.id}.audio.before`);
      checkAsset(project.audio?.after, `portfolio.${project.id}.audio.after`);
      for (const field of ['before', 'after']) if (project.audio?.[field] && !/\.mp3$/i.test(project.audio[field])) throw new Error(`portfolio.${project.id}.audio.${field} needs a local MP3 file.`);
      projectIds.add(project.id);
    }
  }
  if (content.services !== undefined) {
    const s = content.services;
    if (typeof s.enabled !== 'boolean') throw new Error('services.enabled must be true or false, without quotes.');
    if (s.enabled) {
      if (typeof s.bookingEmail !== 'string' || !/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(s.bookingEmail)) throw new Error('services.bookingEmail needs an email address.');
      if (s.consultUrl && !externalUrl(s.consultUrl)) throw new Error('services.consultUrl needs a full https:// booking URL, or an empty URL to use email.');
      if (s.consultMinutes !== undefined && !(Number.isInteger(s.consultMinutes) && s.consultMinutes > 0)) throw new Error('services.consultMinutes must be a whole number of minutes.');
      if (!Array.isArray(s.tiers) || !s.tiers.length) throw new Error('services.tiers must list at least one service.');
      for (const tier of s.tiers) {
        if (!tier || typeof tier.label !== 'string' || !tier.label.trim() || !(typeof tier.pricePerSong === 'number' && tier.pricePerSong > 0)) throw new Error('Every services tier needs a label and a positive pricePerSong number.');
        if (tier.depositUrl && !externalUrl(tier.depositUrl)) throw new Error(`services tier ${tier.label}: depositUrl needs a full https:// payment link, or an empty URL to use email.`);
      }
      const percent = s.payment?.depositPercent;
      if (percent !== undefined && !(typeof percent === 'number' && percent > 0 && percent <= 100)) throw new Error('services.payment.depositPercent must be a number from 1 to 100.');
    }
  }
  if (content.signup !== undefined) {
    if (typeof content.signup.enabled !== 'boolean') throw new Error('signup.enabled must be true or false, without quotes.');
  }
  if (content.store !== undefined) {
    const st = content.store;
    if (!st || typeof st !== 'object') throw new Error('store must be an object.');
    if (typeof st.enabled !== 'boolean') throw new Error('store.enabled must be true or false, without quotes.');
    if (typeof st.brand !== 'string' || !st.brand.trim()) throw new Error('store.brand must be a non-empty string.');
    if (st.tagline !== undefined && (typeof st.tagline !== 'string' || !st.tagline.trim())) throw new Error('store.tagline must be a non-empty string.');
    if (typeof st.supportEmail !== 'string' || !/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(st.supportEmail)) throw new Error('store.supportEmail needs an email address.');
    if (!Array.isArray(st.products) || st.products.length < 1 || st.products.length > 12) throw new Error('store.products must contain between 1 and 12 products.');
    const productIds = new Set();
    for (const product of st.products) {
      if (!product || typeof product !== 'object' || typeof product.id !== 'string' || !/^[a-z0-9-]+$/.test(product.id) || productIds.has(product.id)) throw new Error('Every store product needs a unique lowercase id using letters, numbers, and hyphens.');
      if (typeof product.name !== 'string' || !product.name.trim()) throw new Error(`store.products.${product.id}.name must be a non-empty string.`);
      if (product.short !== undefined && (typeof product.short !== 'string' || !product.short.trim() || product.short.length > 40)) throw new Error(`store.products.${product.id}.short must be a non-empty string of at most 40 characters.`);
      if (typeof product.tagline !== 'string' || !product.tagline.trim()) throw new Error(`store.products.${product.id}.tagline must be a non-empty string.`);
      if (!Array.isArray(product.features) || product.features.length > 6 || product.features.some(f => typeof f !== 'string' || !f.trim())) throw new Error(`store.products.${product.id}.features must be an array of up to 6 non-empty strings.`);
      if (!(typeof product.price === 'number' && Number.isFinite(product.price) && product.price > 0)) throw new Error(`store.products.${product.id}.price must be a positive number.`);
      if (product.image !== undefined && typeof product.image !== 'string') throw new Error(`store.products.${product.id}.image must be a /assets/ file path.`);
      checkAsset(product.image, `store.products.${product.id}.image`);
      if (!(Number.isInteger(product.imageWidth) && product.imageWidth > 0) || !(Number.isInteger(product.imageHeight) && product.imageHeight > 0)) throw new Error(`store.products.${product.id} needs positive integer imageWidth and imageHeight.`);
      if (product.checkoutUrl !== undefined && typeof product.checkoutUrl !== 'string') throw new Error(`store.products.${product.id}.checkoutUrl must be a string.`);
      if (product.checkoutUrl && !externalUrl(product.checkoutUrl)) throw new Error(`store.products.${product.id}.checkoutUrl needs a full https:// URL, or an empty URL.`);
      if (product.stripePaymentLinkId !== undefined && typeof product.stripePaymentLinkId !== 'string') throw new Error(`store.products.${product.id}.stripePaymentLinkId must be a string.`);
      if (product.stripePaymentLinkId && !/^plink_[A-Za-z0-9]+$/.test(product.stripePaymentLinkId)) throw new Error(`store.products.${product.id}.stripePaymentLinkId must match plink_<id>.`);
      if (typeof product.file !== 'string' || !/^[a-z0-9-]+\.(zip|pkg|dmg)$/.test(product.file)) throw new Error(`store.products.${product.id}.file must be a lowercase .zip, .pkg, or .dmg filename.`);
      if (product.macos !== undefined && !(typeof product.macos === 'string' && /^\d+$/.test(product.macos))) throw new Error(`store.products.${product.id}.macos must be a string of digits.`);
      if (product.hotspots !== undefined) {
        if (!Array.isArray(product.hotspots) || product.hotspots.length > 12) throw new Error(`store.products.${product.id}.hotspots must be an array of up to 12 labels.`);
        for (const spot of product.hotspots) {
          const inRange = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
          if (!spot || typeof spot !== 'object' || !inRange(spot.x) || !inRange(spot.y)) throw new Error(`store.products.${product.id}.hotspots need x and y between 0 and 100 (percent of the screenshot).`);
          if (typeof spot.label !== 'string' || !spot.label.trim() || spot.label.length > 32) throw new Error(`store.products.${product.id}.hotspots need a label of at most 32 characters.`);
          if (typeof spot.text !== 'string' || !spot.text.trim() || spot.text.length > 140) throw new Error(`store.products.${product.id}.hotspots need text of at most 140 characters.`);
        }
      }
      productIds.add(product.id);
    }
    if (st.bundle !== undefined) {
      const b = st.bundle;
      if (!b || typeof b !== 'object') throw new Error('store.bundle must be an object.');
      if (!(typeof b.price === 'number' && Number.isFinite(b.price) && b.price > 0)) throw new Error('store.bundle.price must be a positive number.');
      if (!Array.isArray(b.includes) || !b.includes.length || b.includes.some(id => typeof id !== 'string' || !productIds.has(id))) throw new Error('store.bundle.includes must reference existing product ids.');
      if (b.checkoutUrl !== undefined && typeof b.checkoutUrl !== 'string') throw new Error('store.bundle.checkoutUrl must be a string.');
      if (b.checkoutUrl && !externalUrl(b.checkoutUrl)) throw new Error('store.bundle.checkoutUrl needs a full https:// URL, or an empty URL.');
      if (b.stripePaymentLinkId !== undefined && typeof b.stripePaymentLinkId !== 'string') throw new Error('store.bundle.stripePaymentLinkId must be a string.');
      if (b.stripePaymentLinkId && !/^plink_[A-Za-z0-9]+$/.test(b.stripePaymentLinkId)) throw new Error('store.bundle.stripePaymentLinkId must match plink_<id>.');
    }
  }
  if (content.listening && !['overall','7day','1month','3month','6month','12month'].includes(content.listening.period)) throw new Error('Unsupported Last.fm period.');
  if (content.listening) {
    for (const key of ['enabled','demo']) if (typeof content.listening[key] !== 'boolean') throw new Error(`listening.${key} must be true or false, without quotes.`);
    for (const key of ['recent','top']) if ((content.listening[key] !== undefined || (content.listening.enabled && content.listening.demo)) && !Array.isArray(content.listening[key])) throw new Error(`listening.${key} must be an array.`);
  }
  return content;
}
