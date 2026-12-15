import { readFile, mkdir, writeFile, cp, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { matchCoverPreviews } from '../lib/cover-previews.mjs';
import { escape as e, externalUrl, assetUrl, embedUrl, validateContent } from '../lib/content.mjs';

export async function buildSite({ directory=fileURLToPath(new URL('../', import.meta.url)) } = {}) {
const root = resolve(directory) + sep;
let noiseVideo = '';
try { await access(`${root}public/assets/vhs-noise.mp4`); noiseVideo = '/assets/vhs-noise.mp4'; }
catch { /* Use the still texture until a noise loop is supplied. */ }
const c = validateContent(JSON.parse(await readFile(`${root}content.json`, 'utf8')));
const { previews: coverPreviews, warnings: previewWarnings } = await matchCoverPreviews(c.releases, `${root}public`, c.featuredReleaseId);
for (const warning of previewWarnings) console.warn(warning);
const missingArtwork = new Set();
for (const r of c.releases) if (r.artwork) {
  try { await access(`${root}public${r.artwork}`); }
  catch {
    if (r.artworkOptional) missingArtwork.add(r.artwork);
    else throw new Error(`Missing artwork for ${r.id}: add public${r.artwork} or leave artwork blank.`);
  }
}
if (c.artist.photo) {
  try { await access(`${root}public${c.artist.photo}`); }
  catch { throw new Error(`Missing artist photo: add public${c.artist.photo} or leave photo blank.`); }
}
let upcomingCover = '';
if (c.upcomingRelease?.cover) {
  try { await access(`${root}public${c.upcomingRelease.cover}`); upcomingCover = c.upcomingRelease.cover; }
  catch { /* Keep the cover placeholder until the artwork is supplied. */ }
}

let upcomingAudio = '';
if (c.upcomingRelease?.audio) {
  try { await access(`${root}public${c.upcomingRelease.audio}`); upcomingAudio = c.upcomingRelease.audio; }
  catch { /* Playback and download stay unavailable until the MP3 is supplied. */ }
}

const availableAudio = new Set();
for (const r of c.releases) if (r.audio?.src) {
  try { await access(`${root}public${r.audio.src}`); availableAudio.add(r.id); }
  catch { /* A local drop-in file can be supplied later. */ }
}
function tapePlayer(r) {
  const ready = availableAudio.has(r.id);
  return `<div class="tape-player${ready ? ' progressive-player' : ''}" data-audio-player data-fade-in="${r.audio.fadeIn ?? 1}" data-fade-out="${r.audio.fadeOut ?? 1.5}">
    <div class="tape-main"><span class="audio-time" role="timer" aria-label="Elapsed time: 0:00"><span data-time-minutes aria-hidden="true">0</span><span class="audio-time-colon" aria-hidden="true">:</span><span data-time-seconds aria-hidden="true">00</span></span><button class="audio-toggle" aria-label="Play ${e(r.title)}" ${ready ? '' : 'disabled'}><span data-play-symbol aria-hidden="true">▶</span></button><label class="audio-volume-label"><span class="sr-only">Volume</span><input class="audio-volume" type="range" min="0" max="1" step="0.01" value="0.8" aria-label="Volume" ${ready ? '' : 'disabled'}></label>
      <button type="button" class="tape-head-handle" role="slider" aria-label="Scratch track: drag left to rewind" aria-description="Drag left to rewind, right to scratch forward. Arrow keys seek one second; Shift seeks five. Home and End select track boundaries." aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-valuetext="0:00" ${ready ? '' : 'disabled'}></button>
      <svg class="tape-loop" viewBox="0 0 600 140" aria-hidden="true">
        <!-- The continuous tape outline expands into the outer reel edges.
             Only the inner halves are added, so no stroke is hidden or doubled. -->
        <g class="tape-thread">
          <path class="tape-ribbon" d="M80 26 H520 A44 44 0 0 1 520 114 H80 A44 44 0 0 1 80 26 Z"/>
          <path class="tape-travel" pathLength="1200" d="M80 26 H520 A44 44 0 0 1 520 114 H80 A44 44 0 0 1 80 26 Z"/>
        </g>
        <g class="tape-head-mark"><path pathLength="1200" d="M80 26 H520 A44 44 0 0 1 520 114 H80 A44 44 0 0 1 80 26 Z"/></g>
        <g class="tape-guides">
          <path class="tape-inner-rim tape-inner-rim-left" pathLength="1" d="M80 26 A44 44 0 0 1 80 114"/>
          <path class="tape-inner-rim tape-inner-rim-right" pathLength="1" d="M520 114 A44 44 0 0 1 520 26"/>
          <g transform="translate(80 70)"><g class="tape-reel-reveal"><g class="tape-reel"><path d="M0 -38 V-20 M-32.91 19 L-17.32 10 M32.91 19 L17.32 10"/><circle class="tape-hub" cx="0" cy="0" r="5"/></g></g></g>
          <g transform="translate(520 70)"><g class="tape-reel-reveal"><g class="tape-reel"><path d="M0 -38 V-20 M-32.91 19 L-17.32 10 M32.91 19 L17.32 10"/><circle class="tape-hub" cx="0" cy="0" r="5"/></g></g></g>
        </g>
      </svg>
    </div>
    <p class="audio-status" role="status" aria-live="polite">${ready ? 'Ready to play' : 'Audio file pending'}</p>
    <audio preload="none" ${ready ? `src="${e(r.audio.src)}"` : ''}></audio>
    <noscript><p>Enable JavaScript to use the audio player.</p></noscript>
  </div>`;
}
function spotifyUri(value) {
  try {
    const url = new URL(value);
    if (url.hostname !== 'open.spotify.com') return '';
    const match = /^\/(album|track|playlist|episode|show|audiobook)\/([A-Za-z0-9]+)\/?$/.exec(url.pathname);
    return match ? `spotify:${match[1]}:${match[2]}` : '';
  } catch { return ''; }
}
function logoLink(item) {
  const logos = {Spotify:'spotify', 'Apple Music':'applemusic', 'Amazon Music':'amazonmusic', 'YouTube Music':'youtubemusic', Pandora:'pandora',Bandcamp:'bandcamp',TikTok:'tiktok',Tidal:'tidal',Instagram:'instagram',YouTube:'youtube'};
  const logo = logos[item.label];
  const url = externalUrl(item.url);
  const icon = logo ? `<img src="/assets/logos/${logo}.svg" alt="" width="32" height="32">` : `<span aria-hidden="true">↗</span>`;
  const save = item.label === 'Spotify' && url ? spotifyUri(url) : '';
  const saveAttr = save ? ` data-spotify-uri="${e(save)}"` : '';
  return url ? `<a class="platform-logo floating-link" href="${e(url)}"${saveAttr} aria-label="${e(item.label)} (opens in a new tab)" target="_blank" rel="noopener noreferrer">${icon}</a>` : `<span class="platform-logo unavailable" role="img" aria-label="${e(item.label)} — link pending" title="${e(item.label)} — link pending">${icon}</span>`;
}

function image(path, alt, label, className = '', eager = false) {
  const src = missingArtwork.has(path) ? '' : assetUrl(path);
  const loading = eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
  return src ? `<img class="artwork ${className}" src="${e(src)}" alt="${e(alt)}" width="800" height="800" ${loading} decoding="async">` : `<div class="artwork empty-art ${className}" role="img" aria-label="${e(label)}"><span>${e(label)}</span><span class="asset-note">Image placeholder</span></div>`;
}
function link(item, row = false) {
  const url = externalUrl(item.url);
  const text = `<span>${e(item.label)}${row && item.description ? `<small>${e(item.description)}</small>` : ''}</span>${row ? `<span class="link-state">${url ? '↗' : 'Link placeholder'}</span>` : ''}`;
  return url ? `<a class="${row ? 'link-row' : 'text-link'}" href="${e(url)}" target="_blank" rel="noopener noreferrer">${text}<span class="sr-only"> (opens in a new tab)</span></a>` : `<span class="${row ? 'link-row missing-link' : 'text-link missing-link'}" aria-label="${e(item.label)}: link placeholder">${text}${!row ? '<small>Link placeholder</small>' : ''}</span>`;
}
function player(release) {
  const src = embedUrl(release.embed?.provider, release.embed?.url);
  return src ? `<div class="player-slot"><button type="button" class="load-player" data-embed="${e(src)}" data-provider="${e(release.embed.provider)}" data-title="${e(release.title)}">Load ${e(release.embed.provider)} player</button><p class="muted">Loads an external player when you choose. Playback stays under your control.</p></div>` : '<div class="player-placeholder"><span>Music player</span><small>Embed placeholder · Spotify / SoundCloud / YouTube</small></div>';
}
function releaseBody(r) { return `${r.description ? `<p>${e(r.description)}</p>` : ''}<div class="release-links">${(r.links ?? []).map(x => link(x)).join('')}</div>${r.audio ? '' : player(r)}`; }
const streamingServices = ['Spotify', 'Apple Music', 'Amazon Music', 'YouTube Music', 'Tidal'];
function inlineServicesId(r) { return `services-inline-${c.releases.indexOf(r)}`; }
function serviceLogoLinks(r) {
  return streamingServices.map(label => {
    const item = (r.links ?? []).find(item => item.label === label) || {label, url:''};
    const action = item.kind === 'search' ? `Search for ${r.title} by ${c.artist.name} on ${label}` : `Listen to ${r.title} on ${label}`;
    return logoLink(item).replace(`aria-label="${e(label)} (opens in a new tab)"`, `aria-label="${e(action)} (opens in a new tab)" title="${e(action)}"`);
  }).join('');
}
function releaseCover(r, featuredCover = false) {
  const src = missingArtwork.has(r.artwork) ? '' : assetUrl(r.artwork);
  const cover = featuredCover ? image(r.artwork, '', 'Release artwork', '', true) : src ? `<img class="artwork" src="${e(src)}" alt="" width="800" height="800" loading="lazy" decoding="async">` : `<span class="artwork cover-pending" aria-hidden="true"></span>`;
  if (featuredCover) return `<span class="featured-cover">${cover}</span>`;
  const destination = (r.links ?? []).map(item => externalUrl(item.url)).find(Boolean);
  const id = inlineServicesId(r);
  const preview = coverPreviews.get(r.id);
  const previewAttributes = preview ? ` data-preview-src="${e(preview)}" data-preview-start="${e(r.audio?.previewStart ?? 0)}"` : '';
  const previewMarkup = preview ? `<audio data-cover-audio preload="none"></audio><span class="preview-status sr-only" data-preview-status role="status" aria-live="polite"></span>` : '';
  const title = r.type === 'Single' ? `<span class="release-title" aria-hidden="true">“${e(r.title)}”</span>` : '';
  return `<div class="release-tile${title ? ' has-release-title' : ''}" data-release-tile${previewAttributes}><a class="release-cover floating-link" href="${e(destination || `#${id}`)}" data-inline-services="${id}" aria-expanded="false" aria-controls="${id}" aria-label="${preview ? `Preview ${e(r.title)} and show streaming services` : `Show streaming services for ${e(r.title)}`}"${preview ? ' aria-keyshortcuts="Space Enter"' : ''}>${cover}</a>${title}${previewMarkup}<div class="release-services" id="${id}" role="group" aria-label="Streaming services for ${e(r.title)}" hidden><button type="button" class="release-services-close" aria-label="Close streaming services for ${e(r.title)}">×</button><div class="release-services-grid">${serviceLogoLinks(r)}</div></div></div>`;
}
const featured = c.releases.find(r => r.id === c.featuredReleaseId);
const placeholder = c.artist.placeholder || c.releases.some(r => r.placeholder) || (c.listening?.enabled && c.listening?.demo);
const streamingLogos = c.links.filter(x => x.label !== 'TikTok' && x.label !== 'Instagram');
const socialLogos = c.links.filter(x => x.label === 'TikTok' || x.label === 'Instagram');
const emailLogo = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(c.artist.email) ? `<a class="platform-logo floating-link" href="mailto:${e(c.artist.email)}" aria-label="Email ${e(c.artist.name)}"><img src="/assets/logos/email.svg" alt="" width="32" height="32"></a>` : '';
const showSignup = c.signup?.enabled === true;
const backgroundMarkup = `${noiseVideo ? `<video class="vhs-noise-source" data-noise-video data-src="${noiseVideo}" muted loop playsinline preload="none" disablepictureinpicture disableremoteplayback aria-hidden="true" tabindex="-1"></video><canvas class="vhs-noise" data-noise-canvas aria-hidden="true"></canvas>` : ''}`;
const previewMarkup = placeholder ? `<div class="preview-note" aria-hidden="true">${noiseVideo ? '<canvas class="vhs-noise-bar" data-noise-bar></canvas>' : ''}</div>` : '';
const footerMarkup = `<footer><span>${e(c.artist.name)}</span><a href="#main" aria-label="Back to top" title="Back to top"><span aria-hidden="true">↑</span></a></footer>`;
const portfolioProjects = c.portfolio?.projects ?? [];
const portfolioAssets = new Set();
for (const project of portfolioProjects) for (const path of [project.artwork, project.audio?.before, project.audio?.after]) if (path) {
  try { await access(`${root}public${path}`); portfolioAssets.add(path); }
  catch { /* Missing portfolio assets keep their explicit placeholder state. */ }
}
function portfolioServices(services) {
  if (!services?.enabled) return { invite: '', rates: '' };
  const minutes = services.consultMinutes ?? 15;
  const pct = services.payment?.depositPercent ?? 50;
  const currency = services.currency || 'USD';
  const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const money = n => fmt.format(n);
  const mailto = (subject, body) => `mailto:${services.bookingEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const consultHref = externalUrl(services.consultUrl) || mailto(`Project inquiry`, `Hi c4milo,\n\nI'd love to tell you about my project and set up a free ${minutes}-minute call.\n\nLink to demo / rough mix:\nReference tracks:\nTimes that work for me:\n`);
  const depositHref = tier => externalUrl(tier.depositUrl) || mailto(`${tier.label} booking`, `Hi c4milo,\n\nI'm ready to book a ${tier.label}.\n\nLink to rough / stems:\nNumber of songs:\nTarget release date:\n`);
  const invite = `<section class="portfolio-invite" aria-label="Project inquiry"><a class="portfolio-book" href="${e(consultHref)}">Tell me about your project</a><p class="portfolio-invite-note">Send your demo link · <span class="nowrap">Free ${e(minutes)}-minute call</span></p></section>`;
  const tierItems = services.tiers.map(tier => {
    const depUrl = externalUrl(tier.depositUrl);
    const deposit = tier.pricePerSong * pct / 100;
    const label = depUrl
      ? `Book a ${tier.label}: pay the ${pct}% deposit, ${money(deposit)} per song`
      : `Email to book a ${tier.label}, ${money(tier.pricePerSong)} per song`;
    return `<li class="portfolio-rate-item"><a class="portfolio-rate" href="${e(depositHref(tier))}" aria-label="${e(label)}"><span class="portfolio-rate-label">${e(tier.label)}</span><span class="portfolio-rate-price"><span class="portfolio-rate-amount">${e(money(tier.pricePerSong))}</span><span class="portfolio-rate-deposit">${e(money(deposit))} to lock in</span></span><span class="portfolio-rate-action">Book<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg></span></a></li>`;
  }).join('\n');
  const terms = [
    services.payment?.depositPercent != null ? `<li>${e(pct)}% deposit to lock in, balance before final delivery</li>` : '',
    services.revisionsIncluded != null && services.extraRevisionPrice != null ? `<li>${e(services.revisionsIncluded)} revisions included, then ${e(money(services.extraRevisionPrice))} each</li>` : '',
    services.turnaround ? `<li>${e(services.turnaround)}</li>` : '',
    services.rushFee?.description && services.rushFee?.price != null
      ? `<li>Rush: ${e(String(services.rushFee.description).replace(/^./, ch => ch.toLowerCase()))}, +${e(money(services.rushFee.price))}</li>`
      : ''
  ].filter(Boolean).join('').replace(/(\d) /g, '$1\u00a0');
  const deliverables = Array.isArray(services.deliverables) && services.deliverables.length
    ? `<ul>${services.deliverables.map(item => `<li>${e(item)}</li>`).join('')}</ul>`
    : '';
  const addOns = Array.isArray(services.addOns) && services.addOns.length
    ? `<p>Add-ons: ${services.addOns.map(item => `${e(item.label)} +${e(money(item.price))}`).join(', ')}</p>`
    : '';
  const trackLimit = services.trackLimit ? `<p>${e(services.trackLimit)}</p>` : '';
  const policyText = [services.payment?.depositTerms, services.payment?.refundPolicy].filter(Boolean).join(' ');
  const policy = policyText ? `<p>${e(policyText)}</p>` : '';
  const questions = `<p>Questions: <a href="mailto:${e(services.bookingEmail)}">${e(services.bookingEmail)}</a></p>`;
  const rates = `<section class="portfolio-rates" id="rates" aria-labelledby="portfolio-rates-title"><div class="portfolio-work-heading"><h2 id="portfolio-rates-title">Rates</h2><p>Per song · ${e(currency)}</p></div><ul class="portfolio-rate-list">${tierItems}</ul>${terms ? `<ul class="portfolio-terms">${terms}</ul>` : ''}<details class="portfolio-details"><summary>Details<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></summary><div class="portfolio-details-body">${deliverables}${addOns}${trackLimit}${policy}${questions}</div></details><p class="portfolio-rates-fallback">Questions? <a href="${e(consultHref)}">Let’s get in touch</a></p></section>`;
  return { invite, rates };
}
function portfolioPage() {
  const { invite, rates } = portfolioServices(c.services);
  const projects = portfolioProjects.map(project => ({
    ...project,
    artwork: portfolioAssets.has(project.artwork) ? project.artwork : '',
    audio: {
      before: portfolioAssets.has(project.audio?.before) ? project.audio.before : '',
      after: portfolioAssets.has(project.audio?.after) ? project.audio.after : ''
    }
  }));
  const first = projects[0];
  const cover = project => project.artwork
    ? `<img class="portfolio-art" data-cover src="${e(project.artwork)}" alt="${e(project.artworkAlt || `${project.title} cover`)}" width="800" height="800" decoding="async">`
    : `<div class="portfolio-art portfolio-art-empty" data-cover role="img" aria-label="${e(project.title)} cover artwork placeholder"><span>Artwork pending</span></div>`;
  const cards = projects.map((project, index) => {
    const ready = Boolean(project.audio?.before && project.audio?.after);
    return `<li class="portfolio-project${index === 0 ? ' is-selected' : ''}" data-audio-ready="${ready}">
    <button class="portfolio-project-button" type="button" data-project-id="${e(project.id)}" aria-label="Load ${e(project.title)} by ${e(project.artist)}; ${e(project.contribution)}${ready ? '' : '; before and after coming soon'}" aria-pressed="${index === 0}">
      <span class="portfolio-row-index">${String(index + 1).padStart(2, '0')}</span>
      <span class="portfolio-thumb">${project.artwork ? `<img src="${e(project.artwork)}" alt="" width="800" height="800" loading="lazy" decoding="async">` : `<span class="portfolio-thumb-empty" aria-hidden="true"></span>`}</span>
      <span class="portfolio-credit"><span class="portfolio-credit-title" title="${e(project.title)}">${e(project.title)}</span><span class="portfolio-credit-meta">${e(project.artist)} · ${e(project.contribution)}</span></span>
      ${ready ? '' : '<span class="portfolio-row-state">Coming soon</span>'}
    </button>
  </li>`;
  }).join('');
  const data = JSON.stringify(projects).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en" class="no-js">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Portfolio · ${e(c.artist.name)}</title><meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#193d00">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"><script src="/motion-setup.js"></script><link rel="stylesheet" href="/styles.css">
  <script type="module" src="/portfolio-player.js"></script>
</head>
<body class="portfolio-page">
  ${backgroundMarkup}<a class="skip-link" href="#main">Skip to content</a>
  <main id="main" class="portfolio-main">
    <header class="portfolio-top"><a class="portfolio-home" href="/" aria-label="Back to c4milo home">c4milo</a><p class="portfolio-top-note">Mixing and mastering</p></header>
    <section class="portfolio-hero" id="portfolio-player" aria-labelledby="portfolio-title" data-portfolio-player data-active-side="before">
      <div class="portfolio-identity"><h1 id="portfolio-title">${e(first.title)}</h1><p><span data-project-artist>${e(first.artist)}</span><span aria-hidden="true"> · </span><span data-project-contribution>${e(first.contribution)}</span></p></div>
      <div class="portfolio-comparison" data-active-side="before">
        <button type="button" class="portfolio-side" data-toggle-side aria-pressed="false" aria-label="After version">${cover(first)}</button>
      </div>
      <div class="portfolio-transport">
        <button class="portfolio-play" type="button" data-play aria-label="Play" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path data-icon-play d="m8 5 12 7-12 7Z"/><path data-icon-pause d="M8 5v14M16 5v14"/></svg></button>
        <div class="portfolio-progress-wrap"><input data-seek type="range" min="0" max="100" value="0" step="0.1" aria-label="Seek through the selected project" disabled><div class="portfolio-time"><span data-current-time>0:00</span><span data-duration>0:00</span></div></div>
        <button type="button" class="portfolio-switch" data-toggle-side aria-pressed="false" aria-label="After version"><span data-side="before">Before</span><span data-side="after">After</span></button>
      </div>
      <p class="portfolio-audio-status" data-audio-status role="status" aria-live="polite"></p>
    </section>
    ${invite}
    <section class="portfolio-work" aria-labelledby="portfolio-work-title"><div class="portfolio-work-heading"><h2 id="portfolio-work-title">Selected work</h2><p>${projects.length} ${projects.length === 1 ? 'project' : 'projects'}</p></div><ul class="portfolio-grid">${cards}</ul></section>
    ${rates}
    <p class="sr-only" data-selection-status role="status" aria-live="polite"></p>
    <script type="application/json" data-project-data>${data}</script>
  </main>
  ${footerMarkup}
</body></html>`;
}
const html = `<!doctype html>
<html lang="en" class="no-js">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${e(c.artist.name)} · Music & links</title>
  <meta name="description" content="${e(c.artist.aboutEnabled !== false ? c.artist.bio : `Music and releases by ${c.artist.name}.`)}">
  ${placeholder ? '<meta name="robots" content="noindex, nofollow">' : ''}
  <meta name="theme-color" content="#ffffff">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <script src="/motion-setup.js"></script>
  <link rel="stylesheet" href="/styles.css">
  <link rel="modulepreload" href="/audio-player.js">
  <link rel="modulepreload" href="/cover-previews.js">
  <script type="module" src="/app.js"></script>
</head>
<body>
  ${backgroundMarkup}
  <a class="skip-link" href="#main">Skip to content</a>
  ${previewMarkup}
  <main id="main">
    <section id="music" class="featured" aria-labelledby="featured-heading">
      ${featured ? `<div class="cassette-label">${releaseCover(featured, true)}<div class="featured-copy"><p class="section-label">${e(featured.statusLabel || `Featured release${featured.placeholder ? ' · Placeholder' : ''}`)}</p><h1 id="featured-heading">${e(featured.title)}</h1>${featured.audio ? `${featured.description ? `<p>${e(featured.description)}</p>` : ''}` : releaseBody(featured)}</div></div>${featured.audio ? tapePlayer(featured) : ''}<div class="cassette-base" aria-hidden="true"><i></i><i></i><i></i><i></i></div>` : '<h1 id="featured-heading">Music</h1><p>No releases yet.</p>'}
    </section>
    <section id="links" class="links-section" aria-labelledby="links-heading"><h2 id="links-heading" class="streaming-heading">Listen on</h2><div class="platform-logos">${streamingLogos.map(logoLink).join('')}</div><p class="save-status muted" data-spotify-save-status role="status" hidden></p></section>
    ${showSignup ? `<section id="early-listen" class="early-listen" aria-label="Next release preview" data-release-teaser>
      <div class="early-listen-panel">
        <p class="early-listen-invitation">Sign up to unlock the next single.</p>
        <div class="early-listen-copy">
        <form class="early-listen-form" data-preview-signup novalidate>
          <div class="signup-entry">
          <div class="signup-method" role="group" aria-label="Choose email or text updates">
            <button type="button" data-signup-method="email" aria-label="Use email" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg></button>
            <button type="button" data-signup-method="phone" aria-label="Use text messages" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg></button>
          </div>
          <label class="sr-only" for="early-listen-contact" data-contact-label>Your email address</label>
          <div class="early-listen-controls">
            <span class="country-code" hidden><label class="sr-only" for="early-listen-country">Country calling code</label><select id="early-listen-country" name="countryCode" autocomplete="tel-country-code"><option value="1">US +1</option><option value="1">Canada +1</option><option value="61">Australia +61</option><option value="55">Brazil +55</option><option value="33">France +33</option><option value="49">Germany +49</option><option value="91">India +91</option><option value="81">Japan +81</option><option value="52">Mexico +52</option><option value="64">New Zealand +64</option><option value="63">Philippines +63</option><option value="34">Spain +34</option><option value="44">United Kingdom +44</option></select></span>
            <input id="early-listen-contact" name="email" type="email" inputmode="email" autocomplete="email" placeholder="Your email" maxlength="254" required aria-describedby="early-listen-error">
            <button type="submit" aria-label="Subscribe to email updates"><span aria-hidden="true">→</span></button>
          </div>
          </div>
          <label class="signup-consent"><input name="consent" type="checkbox" required><span data-consent-copy>Send me occasional email updates about c4milo releases and shows. Unsubscribe anytime.</span></label>
          <div class="signup-honeypot" aria-hidden="true"><label for="signup-website">Leave this field empty</label><input id="signup-website" name="website" type="text" tabindex="-1" autocomplete="off"></div>
          <p id="early-listen-error" class="signup-error" role="alert" hidden></p>
          <p id="early-listen-note" class="signup-note" role="status" aria-live="polite" hidden></p>
        </form>
        <p class="signup-note signup-confirmed" data-signup-confirmed role="status" aria-live="polite" hidden></p>
        <noscript><p class="signup-note">Enable JavaScript to join the updates list.</p></noscript>
        </div>
        <div class="upcoming-preview">
          <div class="upcoming-cover" ${upcomingCover ? '' : 'role="img" aria-label="Cover art placeholder for the next release"'}>${upcomingCover ? `<img src="${e(upcomingCover)}" alt="How deep is your love? cover" width="800" height="800" loading="lazy">` : ''}</div>
          <div class="upcoming-identity" data-release-identity aria-hidden="true" inert>
            <h2 class="upcoming-title" id="upcoming-heading" tabindex="-1">How deep is your love? (Cover)</h2>
            <p class="upcoming-credit">by c4milo</p>
          </div>
        </div>
        <div class="upcoming-player" data-upcoming-player hidden>
          <audio preload="none" aria-labelledby="upcoming-heading" ${upcomingAudio ? `data-src="${e(upcomingAudio)}"` : ''}></audio>
          <div class="secret-transport">
            <button class="secret-toggle" type="button" aria-label="Play How deep is your love? (Cover)" aria-pressed="false" ${upcomingAudio ? '' : 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path class="secret-play-icon" d="m9 5 11 7-11 7Z" fill="currentColor" stroke="none"/><path class="secret-pause-icon" d="M9 5v14M16 5v14"/></svg></button>
            <div class="secret-progress"><input class="secret-seek" type="range" min="0" max="100" value="0" step="0.1" aria-label="Seek in How deep is your love?" disabled></div>
            ${upcomingAudio ? `<a class="upcoming-download" href="${e(upcomingAudio)}" download="how-deep-is-your-love.mp3" aria-label="Download MP3" title="Download MP3">` : '<button class="upcoming-download" type="button" aria-label="Download MP3 (unavailable)" title="MP3 not available yet" disabled>'}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4"/></svg>${upcomingAudio ? '</a>' : '</button>'}
          </div>
          <p class="sr-only" data-upcoming-audio-status role="status"></p>
        </div>
      </div>
    </section>` : ''}
    ${c.releases.some(r => r.id !== c.featuredReleaseId) ? `<section id="releases" aria-labelledby="releases-heading"><h2 id="releases-heading" class="streaming-heading">Past releases</h2><div class="release-covers">${c.releases.filter(r => r.id !== c.featuredReleaseId).map(r => releaseCover(r)).join('')}</div></section>` : ''}
    ${socialLogos.length || emailLogo ? `<section id="socials" class="socials-section" aria-label="Social media and contact"><div class="social-logos">${socialLogos.map(logoLink).join('')}${emailLogo}</div></section>` : ''}
    ${c.listening?.enabled ? `<section id="listening" aria-labelledby="listening-heading"><div class="section-heading"><h2 id="listening-heading">On my stereo</h2><span id="listening-source" class="muted">${c.listening.demo ? 'Placeholder data' : 'Last.fm'}</span></div><p id="listening-status" class="muted" role="status">${c.listening.demo ? 'Listening layout preview. No account connected.' : 'Loading listening activity…'}</p><div class="listening-tabs" role="tablist" aria-label="Listening activity"><button type="button" id="tab-recent" role="tab" aria-selected="true" aria-controls="panel-recent" data-tab="recent">Recent tracks</button><button type="button" id="tab-top" role="tab" aria-selected="false" aria-controls="panel-top" tabindex="-1" data-tab="top">Top artists</button></div><div id="panel-recent" role="tabpanel" aria-labelledby="tab-recent" tabindex="0"><ol id="recent-list" class="listening-list">${(c.listening.demo ? c.listening.recent : []).map(r=>`<li><div><strong>${e(r.title)}</strong><small>${e(r.artist)}</small></div><span class="muted">${e(r.note)}</span></li>`).join('')}</ol></div><div id="panel-top" role="tabpanel" aria-labelledby="tab-top" tabindex="0" hidden><p class="period muted">${c.listening.demo ? 'Time period placeholder' : `Period: ${e(c.listening.period)}`}</p><ol id="top-list" class="listening-list">${(c.listening.demo ? c.listening.top : []).map(r=>`<li><strong>${e(r.name)}</strong><span class="muted">${e(r.note)}</span></li>`).join('')}</ol></div><noscript><p>Listening tab switching and live updates need JavaScript. Artist music and links remain available.</p></noscript></section>` : ''}
    ${c.artist.aboutEnabled !== false ? `<section id="about" class="about-section" aria-labelledby="about-heading">${image(c.artist.photo, c.artist.photoAlt, 'Artist portrait', 'portrait')}<div><h2 id="about-heading">About ${e(c.artist.name)}</h2><p>${e(c.artist.bio)}</p>${/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(c.artist.email) ? `<a class="text-link" href="mailto:${e(c.artist.email)}">Contact ${e(c.artist.name)}</a>` : '<span class="muted">Contact email placeholder</span>'}</div></section>` : ''}
    <section id="page-links" class="page-links" aria-label="Explore"><a class="page-button" href="/portafolio.html">Portafolio</a><a class="page-button" href="/shop.html">Shop</a></section>
  </main>
  ${footerMarkup}
</body></html>`;
await mkdir(`${root}dist`, { recursive: true });
await cp(`${root}public`, `${root}dist`, { recursive: true });
await writeFile(`${root}dist/index.html`, html.replace(/^ +$/gm, ''));
await writeFile(`${root}dist/portafolio.html`, portfolioPage().replace(/^ +$/gm, ''));
await mkdir(`${root}dist/unlock`, { recursive: true });
await writeFile(`${root}dist/unlock/index.html`, '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=/"><title>Redirecting</title><a href="/">Continue to c4milo</a></html>');
await writeFile(`${root}dist/unlock-config.json`, JSON.stringify({enabled:false}));
for (const [slug, title] of [['shop', 'Shop']]) {
  function blankShopPage() {
    return `<!doctype html>
<html lang="en" class="no-js">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${e(title)} · ${e(c.artist.name)}</title>
  <meta name="robots" content="noindex, nofollow">
  <meta name="theme-color" content="#ffffff">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <script src="/motion-setup.js"></script>
  <link rel="stylesheet" href="/styles.css">
  <script type="module" src="/app.js"></script>
</head>
<body class="blank-page">
  ${backgroundMarkup}
  <a class="skip-link" href="#main">Skip to content</a>
  ${previewMarkup}
  <main id="main" aria-label="${e(title)}" tabindex="-1"></main>
  ${footerMarkup}
</body></html>`;
  }
  function storePage(store) {
    const currency = store.currency || 'USD';
    const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const money = n => fmt.format(n);
    const ringMarker = '<svg class="store-feature-mark" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="2"/></svg>';
    const buyControl = (url, name, primary = false) => {
      const checkout = externalUrl(url);
      const cls = primary ? 'store-buy store-buy-primary' : 'store-buy';
      return checkout
        ? `<a class="${cls}" href="${e(checkout)}" rel="noopener">Buy ${e(name)}</a>`
        : `<p class="store-status">Coming soon</p>`;
    };
    const metaLine = [store.platform, store.formats].filter(Boolean).map(v => e(v)).join(' · ');
    const subtitle = store.tagline || `Mixing plugins by ${c.artist.name}`;
    const chevron = '<svg class="store-chevron" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
    const closeMark = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>';
    const arrow = dir => `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="${dir === 'prev' ? 'm10 4-4 4 4 4' : 'm6 4 4 4-4 4'}"/></svg>`;
    const viewerMarkup = (p, imgSrc) => {
      const spots = Array.isArray(p.hotspots) ? p.hotspots : [];
      if (!imgSrc || !spots.length) return '';
      const vid = `${p.id}-viewer`;
      const ratio = (p.imageWidth / p.imageHeight).toFixed(4);
      const spotButtons = spots.map((s, i) => `<button class="store-spot" type="button" style="--x:${Number(s.x)}%;--y:${Number(s.y)}%" data-spot="${i}" data-label="${e(s.label)}" data-text="${e(s.text)}" aria-pressed="false"><span class="sr-only">${e(s.label)}</span><span aria-hidden="true">${i + 1}</span></button>`).join('');
      return `<dialog class="store-viewer${p.imageWidth / p.imageHeight > 1.8 ? ' is-wide' : p.imageWidth / p.imageHeight < 0.75 ? ' is-tall' : ''}" id="${e(vid)}" aria-labelledby="${e(vid)}-title" data-store-viewer><div class="store-viewer-head"><h3 id="${e(vid)}-title">${e(p.name)}</h3><p class="store-viewer-hint">${spots.length} controls · pick a number</p><button class="store-viewer-close" type="button" data-viewer-close aria-label="Close">${closeMark}</button></div><div class="store-viewer-stage" data-viewer-stage><div class="store-viewer-canvas" style="--ratio:${ratio}"><img src="${e(imgSrc)}" alt="${e(p.imageAlt || p.name)}" width="${e(p.imageWidth)}" height="${e(p.imageHeight)}" loading="lazy" decoding="async">${spotButtons}</div></div><div class="store-viewer-caption"><button class="store-viewer-step" type="button" data-viewer-step="-1" aria-label="Previous control">${arrow('prev')}</button><p class="store-viewer-text" aria-live="polite"><span class="store-viewer-count" data-viewer-count></span><strong data-viewer-label></strong><span data-viewer-desc></span></p><button class="store-viewer-step" type="button" data-viewer-step="1" aria-label="Next control">${arrow('next')}</button></div></dialog>`;
    };
    const productsMarkup = store.products.map((p, index) => {
      const imgSrc = assetUrl(p.image);
      const isWide = p.imageWidth / p.imageHeight > 1.8;
      const viewer = viewerMarkup(p, imgSrc);
      const vid = `${p.id}-viewer`;
      const explore = viewer ? `<button class="store-explore" type="button" data-viewer-open="${e(vid)}" hidden><span>Explore the controls</span><span class="store-explore-count">${p.hotspots.length}</span></button>` : '';
      const media = imgSrc
        ? `<div class="store-media"><a class="store-shot-link" href="${e(imgSrc)}" target="_blank" rel="noopener" aria-label="Open full-size screenshot of ${e(p.name)}"${viewer ? ` data-viewer-open="${e(vid)}"` : ''}><img class="store-shot" src="${e(imgSrc)}" alt="${e(p.imageAlt || p.name)}" width="${e(p.imageWidth)}" height="${e(p.imageHeight)}" loading="lazy" decoding="async"></a>${explore}</div>`
        : '';
      const thumb = imgSrc ? `<span class="store-thumb"><img src="${e(imgSrc)}" alt="" width="${e(p.imageWidth)}" height="${e(p.imageHeight)}"${index === 0 ? '' : ' loading="lazy"'} decoding="async"></span>` : '';
      const features = p.features.length
        ? `<ul class="store-features">${p.features.map(f => `<li>${ringMarker}<span>${e(f)}</span></li>`).join('')}</ul>`
        : '';
      const macos = p.macos ? `<span class="store-req">macOS ${e(p.macos)} or later</span>` : '';
      const summary = `<summary class="store-summary">${thumb}<h2>${e(p.name)}</h2><span class="store-short">${e(p.short || p.tagline)}</span><span class="store-summary-price">${e(money(p.price))}</span><span class="store-toggle" aria-hidden="true">${chevron}</span></summary>`;
      return `<article class="store-product${isWide ? ' is-wide' : ''}" id="${e(p.id)}"><details class="store-fold" name="store-plugins">${summary}<div class="store-detail">${media}<div class="store-info"><div class="store-head"><p class="store-tagline">${e(p.tagline)}</p></div><div class="store-body">${features}<div class="store-row"><div class="store-price-meta"><span class="store-price">${e(money(p.price))}</span>${macos}</div>${buyControl(p.checkoutUrl, p.name)}</div></div></div></div></details>${viewer}</article>`;
    }).join('\n');
    const byId = new Map(store.products.map(p => [p.id, p]));
    let bundleMarkup = '';
    let bundleIndexRow = '';
    let heroBundleAction = '';
    if (store.bundle) {
      const b = store.bundle;
      const included = b.includes.map(id => byId.get(id)).filter(Boolean);
      const separateTotal = included.reduce((sum, p) => sum + p.price, 0);
      const savings = separateTotal - b.price;
      const bundleName = b.name || 'All four';
      const bundleId = b.id || 'bundle';
      const bundleShort = savings > 0 ? `Save ${money(savings)}` : '';
      const bundlePrice = money(b.price);
      const bundleCheckout = externalUrl(b.checkoutUrl);
      heroBundleAction = bundleCheckout
        ? `<a class="store-buy store-buy-primary" href="${e(bundleCheckout)}" rel="noopener">Get ${e(bundleName.toLowerCase())} · ${e(bundlePrice)}</a>`
        : `<p class="store-intro-status">Coming soon · ${e(bundleName)} for ${e(bundlePrice)}</p>`;
      const bundleWas = savings > 0 ? `<s class="store-was"><span class="sr-only">Bought separately: </span>${e(money(separateTotal))}</s>` : '';
      bundleMarkup = `<section class="store-bundle" id="${e(bundleId)}" aria-labelledby="store-bundle-title"><div class="store-bundle-copy"><h2 id="store-bundle-title">${e(bundleName)}</h2><p class="store-bundle-includes">${included.map(p => e(p.name)).join(' · ')}</p>${savings > 0 ? `<p class="store-saving">Save ${e(money(savings))} vs buying separately</p>` : ''}</div><div class="store-bundle-action"><span class="store-bundle-price">${bundleWas}<span class="store-price">${e(bundlePrice)}</span></span>${buyControl(b.checkoutUrl, bundleName.toLowerCase())}</div></section>`;
      bundleIndexRow = `<li class="store-index-item store-index-bundle"><a class="store-index-link" href="#${e(bundleId)}"><span class="store-index-num" aria-hidden="true"></span><span class="store-index-name">${e(bundleName)}</span><span class="store-index-short">${e(bundleShort)}</span><span class="store-index-price">${e(bundlePrice)}</span></a></li>`;
    }
    const indexRows = store.products.map((p, index) =>
      `<li class="store-index-item"><a class="store-index-link" href="#${e(p.id)}"><span class="store-index-num">${String(index + 1).padStart(2, '0')}</span><span class="store-index-name">${e(p.name)}</span><span class="store-index-short">${e(p.short || '')}</span><span class="store-index-price">${e(money(p.price))}</span></a></li>`
    ).join('') + bundleIndexRow;
    const indexMarkup = `<ol class="store-index" aria-label="Plugins and prices">${indexRows}</ol>`;
    const deliveryLine = store.delivery ? `<p>${e(store.delivery)}</p>` : '';
    const policyLine = `<p>${store.policy ? `${e(store.policy)}. ` : ''}Trouble installing? Email <a href="mailto:${e(store.supportEmail)}">${e(store.supportEmail)}</a></p>`;
    const currencyLine = `<p>Prices in ${e(currency)}</p>`;
    return `<!doctype html>
<html lang="en" class="no-js">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${e(title)} · ${e(c.artist.name)}</title>
  <meta name="robots" content="noindex, nofollow">
  <meta name="theme-color" content="#193d00">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <script src="/motion-setup.js"></script>
  <link rel="stylesheet" href="/styles.css">
  <script type="module" src="/app.js"></script>
  <script type="module" src="/store.js"></script>
</head>
<body class="store-page">
  ${backgroundMarkup}
  <a class="skip-link" href="#main">Skip to content</a>
  ${previewMarkup}
  <main id="main" class="store-main">
    <header class="store-top"><a class="store-home" href="/" aria-label="Back to ${e(c.artist.name)} home">${e(c.artist.name)}</a><p class="store-top-note">Plugins</p></header>
    <section class="store-intro" aria-labelledby="store-heading">
      <div class="store-intro-copy">
        <h1 id="store-heading">${e(store.brand)}</h1>
        <p class="store-subtitle">${e(subtitle)}</p>
        ${metaLine ? `<p class="store-meta">${metaLine}</p>` : ''}
        ${heroBundleAction ? `<div class="store-intro-action">${heroBundleAction}</div>` : ''}
      </div>
      ${indexMarkup}
    </section>
    <section class="store-products" aria-label="Plugins">
      ${productsMarkup}
    </section>
    ${bundleMarkup}
    <section class="store-terms" aria-label="Store details">
      ${deliveryLine}
      ${policyLine}
      ${currencyLine}
    </section>
  </main>
  ${footerMarkup}
</body></html>`;
  }
  function storeThanksPage() {
    const supportEmail = c.store?.supportEmail || c.services?.bookingEmail || c.artist.email || 'info@c4milo.com';
    return `<!doctype html>
<html lang="en" class="no-js">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Thank you · ${e(c.artist.name)}</title>
  <meta name="robots" content="noindex, nofollow">
  <meta name="theme-color" content="#193d00">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <script src="/motion-setup.js"></script>
  <link rel="stylesheet" href="/styles.css">
  <script type="module" src="/app.js"></script>
  <script type="module" src="/store-thanks.js"></script>
</head>
<body class="store-page store-thanks-page">
  ${backgroundMarkup}
  <a class="skip-link" href="#main">Skip to content</a>
  ${previewMarkup}
  <main id="main" class="store-main">
    <header class="store-top"><a class="store-home" href="/" aria-label="Back to ${e(c.artist.name)} home">${e(c.artist.name)}</a><a class="store-top-note" href="/shop.html">Plugins</a></header>
    <section class="store-thanks" data-store-thanks data-support-email="${e(supportEmail)}" aria-labelledby="thanks-heading">
      <h1 id="thanks-heading">Thank you</h1>
      <p class="store-thanks-status" data-thanks-status role="status" aria-live="polite">Getting your downloads</p>
      <ul class="store-downloads" data-downloads></ul>
      <p class="store-thanks-support">No email, or trouble installing? Email <a href="mailto:${e(supportEmail)}">${e(supportEmail)}</a></p>
    </section>
  </main>
  ${footerMarkup}
</body></html>`;
  }
  const shopHtml = c.store?.enabled === true ? storePage(c.store) : blankShopPage();
  await writeFile(`${root}dist/${slug}.html`, shopHtml.replace(/^ +$/gm, ''));
  await writeFile(`${root}dist/shop-thanks.html`, storeThanksPage().replace(/^ +$/gm, ''));
}
await writeFile(`${root}dist/listening-config.json`, JSON.stringify({demo:!!c.listening?.demo,period:c.listening?.period ?? '1month'}));
await writeFile(`${root}dist/spotify-config.json`, JSON.stringify({clientId:(process.env.SPOTIFY_CLIENT_ID ?? '').trim()}));
await fingerprintReferencedAssets(`${root}dist`, root);
return { previewWarnings, placeholder:!!placeholder, outputDirectory:`${root}dist` };
}

async function fingerprintReferencedAssets(outputDirectory, projectRoot) {
  const textExtensions = new Set(['.css','.html','.js','.json','.svg','.txt','.xml']);
  const walk = async directory => {
    const files = [];
    for (const entry of await (await import('node:fs/promises')).readdir(directory, {withFileTypes:true})) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) files.push(...await walk(path));
      else if (entry.isFile()) files.push(path);
    }
    return files;
  };
  const textFiles = (await walk(outputDirectory)).filter(path => textExtensions.has(path.slice(path.lastIndexOf('.'))));
  const sources = await Promise.all(textFiles.map(async path => [path, await readFile(path, 'utf8')]));
  const references = new Set(sources.flatMap(([, text]) => text.match(/\/assets\/[\w./-]+/g) ?? []));
  const versioned = new Map();
  for (const reference of references) {
    const sourcePath = `${projectRoot}public${reference}`;
    try {
      const bytes = await readFile(sourcePath);
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
      const slash = reference.lastIndexOf('/');
      const dot = reference.lastIndexOf('.');
      const versionedPath = `/_assets${reference.slice(0, slash + 1)}${reference.slice(slash + 1, dot)}.${hash}${reference.slice(dot)}`;
      const outputPath = `${outputDirectory}${versionedPath}`;
      await mkdir(outputPath.slice(0, outputPath.lastIndexOf('/')), {recursive:true});
      await writeFile(outputPath, bytes);
      versioned.set(reference, versionedPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const rewrite = text => text.replace(/\/assets\/[\w./-]+/g, path => versioned.get(path) ?? path);
  await Promise.all(sources.map(([path, text]) => writeFile(path, rewrite(text))));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
await buildSite();
console.log('Built dist/ from content.json.');
}
