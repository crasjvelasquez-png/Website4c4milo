import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite } from '../scripts/build.mjs';
import { validateContent } from '../lib/content.mjs';

const source = new URL('../', import.meta.url);
const baseline = JSON.parse(await readFile(new URL('content.json',source),'utf8'));
async function fixture(run) {
  const directory = await mkdtemp(join(tmpdir(),'artist-build-'));
  const content = structuredClone(baseline);
  content.releases = content.releases.filter(r => r.id !== 'how-deep-is-your-love');
  content.featuredReleaseId = 'querida';
  await cp(new URL('public',source),join(directory,'public'),{recursive:true});
  const save = () => writeFile(join(directory,'content.json'),JSON.stringify(content));
  try { await save(); await run({directory,content,save}); }
  finally { await rm(directory,{recursive:true}); }
}

test('noise video is optional and copied into the build when supplied',async()=>fixture(async({directory})=>{
  await rm(join(directory,'public/assets/vhs-noise.mp4'),{force:true});
  await buildSite({directory});
  assert.doesNotMatch(await readFile(join(directory,'dist/index.html'),'utf8'),/data-noise-video/);
  await writeFile(join(directory,'public/assets/vhs-noise.mp4'),'video fixture');
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/index.html'),'utf8');
  const video = html.match(/data-noise-video data-src="(\/_assets\/assets\/vhs-noise\.[a-f0-9]{12}\.mp4)" muted loop playsinline preload="none"/);
  assert.ok(video);
  assert.equal(await readFile(join(directory,'dist'+video[1]),'utf8'),'video fixture');
  assert.match(await readFile(join(directory,'dist/_headers'),'utf8'),/\/_assets\/\*[\s\S]*max-age=31536000, immutable/);
  assert.equal(await readFile(join(directory,'dist/assets/vhs-noise.mp4'),'utf8'),'video fixture');
}));

test('retired unlock page redirects without publishing game configuration',async()=>fixture(async({directory})=>{
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/index.html'),'utf8');
  assert.doesNotMatch(html,/class="unlock-cta"|href="\/unlock"/);
  assert.match(await readFile(join(directory,'dist/unlock/index.html'),'utf8'),/http-equiv="refresh" content="0;url=\/"/);
  assert.deepEqual(JSON.parse(await readFile(join(directory,'dist/unlock-config.json'),'utf8')),{enabled:false});
}));

test('bad content edits fail before replacing the working generated page',async()=>fixture(async({directory,content,save})=>{
  await buildSite({directory});
  const previous = await readFile(join(directory,'dist/index.html'),'utf8');
  content.releases[0].embed.url = 'https://invalid.example/player';
  await save();
  await assert.rejects(buildSite({directory}),/Unsupported embed URL/);
  assert.equal(await readFile(join(directory,'dist/index.html'),'utf8'),previous);
  content.releases[0].embed.url = '';
  content.releases[0].artwork = '/assets/missing.webp';
  content.releases[0].artworkOptional = false;
  await save();
  await assert.rejects(buildSite({directory}),/Missing artwork.*leave artwork blank/);
  assert.equal(await readFile(join(directory,'dist/index.html'),'utf8'),previous);
  await writeFile(join(directory,'content.json'),'{broken JSON');
  await assert.rejects(buildSite({directory}),SyntaxError);
  assert.equal(await readFile(join(directory,'dist/index.html'),'utf8'),previous);
}));

test('disabling demo listening lets a finished artist site leave preview mode',async()=>fixture(async({directory,content,save})=>{
  content.artist.placeholder = false;
  for (const release of content.releases) release.placeholder = false;
  content.listening.enabled = false;
  await save();
  assert.equal((await buildSite({directory})).placeholder,false);
  const html = await readFile(join(directory,'dist/index.html'),'utf8');
  assert.doesNotMatch(html,/name="robots"|class="preview-note"|id="listening"/);
  content.listening.enabled = true;
  await save(); await buildSite({directory});
  assert.match(await readFile(join(directory,'dist/index.html'),'utf8'),/noindex, nofollow/);
}));

test('empty discography and safe content escaping build without inventing releases',async()=>fixture(async({directory,content,save})=>{
  content.releases = [];
  content.artist.name = 'Artist <script>alert(1)</script>';
  content.listening.enabled = false;
  await save(); await buildSite({directory});
  const html = await readFile(join(directory,'dist/index.html'),'utf8');
  assert.match(html,/No releases yet/);
  assert.match(html,/Artist &lt;script&gt;/);
  assert.doesNotMatch(html,/<script>alert\(1\)/);
}));

test('invalid link and asset edits explain the affected content field',()=>{
  const content = structuredClone(baseline);
  content.releases = content.releases.filter(r => r.id !== 'how-deep-is-your-love');
  content.featuredReleaseId = 'querida';
  content.links[0].url = 'spotify.com/artist/example';
  assert.throws(()=>validateContent(content),/Spotify needs a full https/);
  content.links[0].url = '';
  content.artist.photo = '/assets/a photo.webp';
  assert.throws(()=>validateContent(content),/artist.photo must be/);
  content.artist.photo = '';
  content.listening.enabled = 'false';
  assert.throws(()=>validateContent(content),/enabled must be true or false, without quotes/);
});

test('signup form exposes accessible email and text choices',async()=>fixture(async({directory,content,save})=>{
  content.signup = {enabled:true};
  await save(); await buildSite({directory});
  const html = await readFile(join(directory,'dist/index.html'),'utf8');
  assert.match(html,/Sign up to unlock the next single\./);
  assert.match(html,/<div class="preview-note" aria-hidden="true">(?:<canvas class="vhs-noise-bar" data-noise-bar><\/canvas>)?<\/div>/);
  assert.match(html,/<meta name="theme-color" content="#ffffff">/);
  assert.doesNotMatch(html,/<header class="site-header">/);
  assert.ok(html.indexOf('class="early-listen-invitation"') < html.indexOf('class="signup-entry"'));
  assert.ok(html.indexOf('class="signup-entry"') < html.indexOf('class="upcoming-preview"'));
  assert.doesNotMatch(html,/Structure preview|Preview includes placeholder content/);
  assert.match(html,/<label class="sr-only" for="early-listen-contact" data-contact-label>Your email address<\/label>/);
  assert.match(html,/data-signup-method="email" aria-label="Use email" aria-pressed="true"><svg[^>]*aria-hidden="true"/);
  assert.match(html,/data-signup-method="phone" aria-label="Use text messages" aria-pressed="false"><svg[^>]*aria-hidden="true"/);
  assert.match(html,/<select id="early-listen-country" name="countryCode" autocomplete="tel-country-code">/);
  assert.match(html,/<option value="1">US \+1<\/option>/);
  assert.match(html,/type="submit" aria-label="Subscribe to email updates"><span aria-hidden="true">→<\/span>/);
  assert.match(html,/<input name="consent" type="checkbox" required>/);
  assert.match(html,/<p id="early-listen-note" class="signup-note" role="status" aria-live="polite" hidden><\/p>/);
  assert.doesNotMatch(html,/Join the list for release news and upcoming shows\./);
}));


test('gallery covers have five inline services while featured Querida has no popup',async()=>fixture(async({directory,content,save})=>{
  content.releases[0].title = 'Querida <special>';
  await save(); await buildSite({directory});
  const html = await readFile(join(directory,'dist/index.html'),'utf8');
  assert.equal((html.match(/data-service-picker=/g) ?? []).length,0);
  assert.doesNotMatch(html,/class="service-picker"/);
  assert.match(html,/<span class="featured-cover">/);
  assert.doesNotMatch(html,/featured-cover floating-link|aria-haspopup="dialog"/);
  const gallery = html.match(/<div class="release-covers">([\s\S]*?)<\/section>/)?.[1];
  assert.ok(gallery);
  assert.doesNotMatch(gallery,/featured-cover|Image placeholder|Release artwork/);
  const tiles = gallery.split(/<div class="release-tile(?: has-release-title)?" data-release-tile\b[^>]*>/).slice(1);
  assert.equal(tiles.length,content.releases.length-1);
  for (const [index,tile] of tiles.entries()) {
    assert.match(tile,new RegExp(`data-inline-services="services-inline-${index+1}"`));
    assert.match(tile,new RegExp(`class="release-services" id="services-inline-${index+1}"`));
    assert.equal((tile.match(/<a class="platform-logo/g) ?? []).length,5);
    for (const name of ['spotify','applemusic','amazonmusic','youtubemusic','tidal']) assert.match(tile,new RegExp(`/_assets/assets/logos/${name}\\.[a-f0-9]{12}\\.svg`));
  }
  assert.doesNotMatch(gallery,/<img[^>]*alt="[^"\s]+/);
  assert.match(html,/<h1 id="featured-heading">Querida &lt;special&gt;<\/h1>/);
  assert.match(tiles[0],/Listen to CRUSH. on Tidal/);
  assert.match(tiles[1],/Search for circles by c4milo on YouTube Music/);
  assert.match(tiles[2],/Listen to NMF on Spotify/);
  assert.doesNotMatch(html,/Querida <special>/);
}));

test('hidden signup omits the early-listen box while keeping page spacing',async()=>fixture(async({directory,content,save})=>{
  content.signup = {enabled:false};
  await save(); await buildSite({directory});
  const html = await readFile(join(directory,'dist/index.html'),'utf8');
  assert.doesNotMatch(html,/id="early-listen"|Sign up to unlock the next single/);
  assert.match(html,/id="links"/);
  assert.match(html,/id="releases"/);
}));

test('portfolio builds a project grid and leaves incomplete paired audio disabled',async()=>fixture(async({directory,content,save})=>{
  content.portfolio.projects[2].audio = {before:'',after:''};
  await save();
  await buildSite({directory});
  let html = await readFile(join(directory,'dist/portafolio.html'),'utf8');
  assert.equal((html.match(/class="portfolio-project(?: is-selected)?"/g) ?? []).length,3);
  assert.match(html,/<p>3 projects<\/p>/);
  assert.match(html,/data-audio-ready="false"/);
  assert.match(html,/aria-label="Load Spark by Ayush; Mixing; before and after coming soon"/);
  assert.match(html,/<span class="portfolio-row-state">Coming soon<\/span>/);
  assert.match(html,/data-active-side="before"/);
  assert.equal((html.match(/data-cover\b/g) ?? []).length,1);
  assert.match(html,/<button type="button" class="portfolio-side" data-toggle-side aria-pressed="false" aria-label="After version">/);
  assert.match(html,/<button type="button" class="portfolio-switch" data-toggle-side aria-pressed="false" aria-label="After version"><span data-side="before">Before<\/span><span data-side="after">After<\/span><\/button>/);
  assert.match(html,/data-play aria-label="Play" disabled/);
  assert.match(html,/<p class="portfolio-audio-status" data-audio-status role="status" aria-live="polite"><\/p>/);
  assert.doesNotMatch(html,/Audio pending/);
  assert.match(html,/portfolio-player\.js/);
  assert.match(html,/Forest/);
  content.portfolio.projects = [content.portfolio.projects[0]];
  await save();
  await buildSite({directory});
  html = await readFile(join(directory,'dist/portafolio.html'),'utf8');
  assert.equal((html.match(/class="portfolio-project(?: is-selected)?"/g) ?? []).length,1);
  assert.match(html,/<p>1 project<\/p>/);
}));

test('portfolio audio is enabled only after both configured MP3s exist and content stays escaped',async()=>fixture(async({directory,content,save})=>{
  content.portfolio.projects[0].title = '<Song>';
  content.portfolio.projects[0].audio = {before:'/assets/before.mp3',after:'/assets/after.mp3'};
  await save();
  await buildSite({directory});
  let html = await readFile(join(directory,'dist/portafolio.html'),'utf8');
  assert.doesNotMatch(html,/Audio pending/);
  assert.match(html,/data-audio-ready="false"/);
  assert.match(html,/aria-label="Load &lt;Song&gt; by Paco; Mixing; before and after coming soon"/);
  await writeFile(join(directory,'public/assets/before.mp3'),'before');
  await writeFile(join(directory,'public/assets/after.mp3'),'after');
  await buildSite({directory});
  html = await readFile(join(directory,'dist/portafolio.html'),'utf8');
  assert.match(html,/&lt;Song&gt;/);
  const before = html.match(/"before":"(\/_assets\/assets\/before\.[a-f0-9]{12}\.mp3)"/);
  assert.match(html,/"after":"\/_assets\/assets\/after\.[a-f0-9]{12}\.mp3"/);
  assert.ok(before);
  assert.match(html,/data-audio-ready="true"/);
  assert.doesNotMatch(html,/Before \/ After/);
  assert.match(html,/aria-label="Load &lt;Song&gt; by Paco; Mixing"/);
  assert.doesNotMatch(html,/Load &lt;Song&gt; by Paco; Mixing; before and after coming soon/);
  assert.match(html,/data-play aria-label="Play" disabled/);
  assert.equal(await readFile(join(directory,'dist'+before[1]),'utf8'),'before');
}));

test('portfolio requires between 1 and 15 uniquely identified projects and MP3 tracks',()=>{
  const content = structuredClone(baseline);
  content.releases = content.releases.filter(r => r.id !== 'how-deep-is-your-love');
  content.featuredReleaseId = 'querida';
  content.portfolio = {projects:[]};
  assert.throws(()=>validateContent(content),/between 1 and 15 projects/);
  content.portfolio.projects = Array.from({length:16},(_,i)=>({id:`p${i}`,title:`P${i}`,artist:'Artist',contribution:'Mixing',artwork:'',audio:{before:'',after:''}}));
  assert.throws(()=>validateContent(content),/between 1 and 15 projects/);
  content.portfolio.projects = Array.from({length:15},(_,i)=>({id:`p${i}`,title:`P${i}`,artist:'Artist',contribution:'Mixing',artwork:'',audio:{before:'',after:''}}));
  assert.doesNotThrow(()=>validateContent(content));
  content.portfolio.projects = Array.from({length:1},(_,i)=>({id:`p${i}`,title:`P${i}`,artist:'Artist',contribution:'Mixing',artwork:'',audio:{before:'',after:''}}));
  assert.doesNotThrow(()=>validateContent(content));
  content.portfolio.projects[0].audio.before = '/assets/track.wav';
  assert.throws(()=>validateContent(content),/needs a local MP3/);
});

test('secret release enables playback and a local MP3 download only when its file exists',async()=>fixture(async({directory,content,save})=>{
  content.signup = {enabled:true};
  content.upcomingRelease = {audio:'/assets/secret-test.mp3',cover:''};
  await save(); await buildSite({directory});
  let html = await readFile(join(directory,'dist/index.html'),'utf8');
  assert.match(html,/data-upcoming-player hidden/);
  assert.match(html,/aria-label="Download MP3 \(unavailable\)"[^>]*disabled/);
  assert.doesNotMatch(html,/data-src="\/assets\/secret-test.mp3"/);
  await writeFile(join(directory,'public/assets/secret-test.mp3'),'test media fixture');
  await buildSite({directory});
  html = await readFile(join(directory,'dist/index.html'),'utf8');
  const secret = html.match(/<audio preload="none" aria-labelledby="upcoming-heading" data-src="(\/_assets\/assets\/secret-test\.[a-f0-9]{12}\.mp3)"/);
  assert.ok(secret);
  assert.match(html,/href="\/_assets\/assets\/secret-test\.[a-f0-9]{12}\.mp3" download="how-deep-is-your-love.mp3"/);
  assert.doesNotMatch(html,/disabled>Download MP3/);
  assert.equal(await readFile(join(directory,'dist'+secret[1]),'utf8'),'test media fixture');
  content.upcomingRelease.audio = '/assets/secret.wav';
  assert.throws(()=>validateContent(content),/upcomingRelease.audio needs a local MP3/);
}));

test('portfolio renders booking invite and rates with mailto fallbacks by default',async()=>fixture(async({directory})=>{
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/portafolio.html'),'utf8');
  assert.match(html,/<section class="portfolio-hero"[\s\S]*?<\/section>\s*<section class="portfolio-invite"/);
  assert.match(html,/href="mailto:info@c4milo\.com\?subject=Project%20inquiry[^"]*"/);
  assert.equal((html.match(/class="portfolio-rate"/g) ?? []).length,3);
  for (const amount of ['$100','$150','$220']) assert.match(html,new RegExp(`class="portfolio-rate-amount">\\${amount}<`));
  for (const deposit of ['$50 to lock in','$75 to lock in','$110 to lock in']) assert.match(html,new RegExp(`class="portfolio-rate-deposit">\\${deposit}<`));
}));

test('portfolio uses configured Cal.com and Stripe deposit URLs when supplied',async()=>fixture(async({directory,content,save})=>{
  content.services.consultUrl = 'https://cal.com/example/15min';
  content.services.tiers[1].depositUrl = 'https://buy.stripe.com/test_123';
  await save();
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/portafolio.html'),'utf8');
  assert.match(html,/class="portfolio-book" href="https:\/\/cal\.com\/example\/15min"/);
  assert.match(html,/class="portfolio-rates-fallback"[\s\S]*href="https:\/\/cal\.com\/example\/15min"/);
  assert.match(html,/href="https:\/\/buy\.stripe\.com\/test_123" aria-label="Book a Mix: pay the 50% deposit, \$75 per song"/);
}));

test('disabling services omits both booking invite and rates sections',async()=>fixture(async({directory,content,save})=>{
  content.services.enabled = false;
  await save();
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/portafolio.html'),'utf8');
  assert.doesNotMatch(html,/class="portfolio-invite"|class="portfolio-rates"/);
}));

test('services validation rejects unsafe consultUrl, depositUrl, and invalid bookingEmail',()=>{
  const badConsult = structuredClone(baseline);
  badConsult.services.consultUrl = 'http://x.com';
  assert.throws(()=>validateContent(badConsult),/services\.consultUrl needs a full https/);

  const badDeposit = structuredClone(baseline);
  badDeposit.services.tiers[0].depositUrl = 'javascript:alert(1)';
  assert.throws(()=>validateContent(badDeposit),/depositUrl needs a full https/);

  const badEmail = structuredClone(baseline);
  badEmail.services.bookingEmail = 'bad';
  assert.throws(()=>validateContent(badEmail),/services\.bookingEmail needs an email address/);
});

test('shop page renders all four plugins, price index, wide layout, tagline and Coming soon when checkoutUrl is empty',async()=>fixture(async({directory,content,save})=>{
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/shop.html'),'utf8');
  assert.match(html,/<p class="store-subtitle">Plugins for vocals and low end, by c4milo<\/p>/);
  assert.match(html,/Clean ducking or ring-mod color/);
  assert.doesNotMatch(html,/ring-mod colour/);
  const indexHtml = html.match(/<ol class="store-index"[^>]*>([\s\S]*?)<\/ol>/)?.[1] ?? '';
  const indexHrefs = [...indexHtml.matchAll(/<a class="store-index-link" href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(indexHrefs,['#less','#lessroom','#levelrider','#ringchain','#bundle']);
  assert.match(indexHtml,/Save \$37/);
  const introHtml = html.match(/<section class="store-intro"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '';
  assert.match(introHtml,/<p class="store-intro-status">Coming soon · All four for \$79<\/p>/);
  assert.doesNotMatch(introHtml,/store-buy/);
  const lessArticle = html.match(/<article class="store-product is-wide" id="less">[\s\S]*?<\/article>/)?.[0] ?? '';
  assert.match(lessArticle,/class="store-shot-link" href="\/_assets\/assets\/store\/less\.[a-f0-9]{12}\.webp"/);
  assert.match(html,/<article class="store-product is-wide" id="less">/);
  for (const id of ['lessroom','levelrider','ringchain']) {
    assert.match(html,new RegExp(`<article class="store-product" id="${id}">`));
  }
  for (const name of ['Less','LessRoom','LevelRider','RingChain']) assert.match(html,new RegExp(`<h2>${name}</h2>`));
  for (const price of ['$29','$39','$19','$79']) assert.match(html,new RegExp(`class="store-price">\\${price}<`));
  const bundleSection = html.match(/<section class="store-bundle"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.match(bundleSection,/<span class="store-bundle-price"><s class="store-was"><span class="sr-only">Bought separately: <\/span>\$116<\/s><span class="store-price">\$79<\/span><\/span>/);
  assert.match(html,/Save \$37 vs buying separately/);
  assert.equal((html.match(/<p class="store-status">Coming soon<\/p>/g) ?? []).length,5);
  assert.ok((html.match(/Coming soon/g) ?? []).length >= 6);

  delete content.store.tagline;
  await save();
  await buildSite({directory});
  const fallbackHtml = await readFile(join(directory,'dist/shop.html'),'utf8');
  assert.match(fallbackHtml,/<p class="store-subtitle">Mixing plugins by c4milo<\/p>/);
}));

test('shop page renders a checkout link when checkoutUrl is configured for a product or bundle',async()=>fixture(async({directory,content,save})=>{
  content.store.products[0].checkoutUrl = 'https://buy.stripe.com/test_abc';
  content.store.bundle.checkoutUrl = 'https://buy.stripe.com/test_bundle';
  await save();
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/shop.html'),'utf8');
  const introHtml = html.match(/<section class="store-intro"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '';
  assert.match(introHtml,/<a class="store-buy store-buy-primary" href="https:\/\/buy\.stripe\.com\/test_bundle" rel="noopener">Get all four · \$79<\/a>/);
  assert.doesNotMatch(introHtml,/Coming soon/);
  const lessArticle = html.match(/<article class="store-product is-wide" id="less">[\s\S]*?<\/article>/)?.[0] ?? '';
  assert.match(lessArticle,/<a class="store-buy" href="https:\/\/buy\.stripe\.com\/test_abc" rel="noopener">Buy Less<\/a>/);
  assert.doesNotMatch(lessArticle,/Coming soon/);
  const bundleSection = html.match(/<section class="store-bundle"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.match(bundleSection,/<a class="store-buy" href="https:\/\/buy\.stripe\.com\/test_bundle" rel="noopener">Buy all four<\/a>/);
}));

test('shop cards start folded and each plugin has a labelled full-size viewer',async()=>fixture(async({directory})=>{
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/shop.html'),'utf8');
  assert.match(html,/<script type="module" src="\/store\.js"><\/script>/);
  const folds = html.match(/<details class="store-fold"[^>]*>/g) ?? [];
  assert.equal(folds.length,4);
  for (const tag of folds) { assert.doesNotMatch(tag,/\bopen\b/); assert.match(tag,/name="store-plugins"/); }
  assert.match(html,/<summary class="store-summary">[\s\S]*?<h2>Less<\/h2><span class="store-short">S sounds and mouth clicks<\/span><span class="store-summary-price">\$29<\/span>/);
  for (const id of ['less','lessroom','levelrider','ringchain']) {
    const article = html.match(new RegExp(`<article class="store-product[^"]*" id="${id}">[\\s\\S]*?<\\/article>`))?.[0] ?? '';
    assert.match(article,new RegExp(`<dialog class="store-viewer[^"]*" id="${id}-viewer"`));
    assert.match(article,new RegExp(`<button class="store-explore" type="button" data-viewer-open="${id}-viewer" hidden>`));
    assert.match(article,new RegExp(`class="store-shot-link" href="[^"]+" target="_blank" rel="noopener" aria-label="Open full-size screenshot of [^"]+" data-viewer-open="${id}-viewer"`));
  }
  const lessViewer = html.match(/<dialog [^>]*id="less-viewer"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.equal((lessViewer.match(/class="store-spot"/g) ?? []).length,9);
  assert.match(lessViewer,/style="--x:85%;--y:32%" data-spot="7" data-label="Spectrum"/);
}));

test('store hotspot validation rejects out-of-range positions and missing text',()=>{
  const badX = structuredClone(baseline);
  badX.store.products[0].hotspots[0].x = 120;
  assert.throws(()=>validateContent(badX),/hotspots need x and y between 0 and 100/);
  const noText = structuredClone(baseline);
  noText.store.products[0].hotspots[0].text = '';
  assert.throws(()=>validateContent(noText),/hotspots need text/);
  const noSpots = structuredClone(baseline);
  delete noSpots.store.products[0].hotspots;
  assert.doesNotThrow(()=>validateContent(noSpots));
});

test('store validation rejects unsafe checkoutUrl, invalid file names, bad tagline/short and unknown bundle product ids',()=>{
  const badUrl = structuredClone(baseline);
  badUrl.store.products[0].checkoutUrl = 'http://buy.stripe.com/test_abc';
  assert.throws(()=>validateContent(badUrl),/checkoutUrl needs a full https/);

  const badFile = structuredClone(baseline);
  badFile.store.products[0].file = '../x.zip';
  assert.throws(()=>validateContent(badFile),/\.file must be/);

  const badBundle = structuredClone(baseline);
  badBundle.store.bundle.includes = ['less','nonexistent'];
  assert.throws(()=>validateContent(badBundle),/store\.bundle\.includes/);

  const badTagline = structuredClone(baseline);
  badTagline.store.tagline = '   ';
  assert.throws(()=>validateContent(badTagline),/store\.tagline must be/);

  const badShortEmpty = structuredClone(baseline);
  badShortEmpty.store.products[0].short = '';
  assert.throws(()=>validateContent(badShortEmpty),/\.short must be/);

  const badShortLong = structuredClone(baseline);
  badShortLong.store.products[0].short = 'x'.repeat(41);
  assert.throws(()=>validateContent(badShortLong),/at most 40 characters/);
});

test('shop-thanks page builds and loads /store-thanks.js',async()=>fixture(async({directory})=>{
  await buildSite({directory});
  const html = await readFile(join(directory,'dist/shop-thanks.html'),'utf8');
  assert.match(html,/<script type="module" src="\/store-thanks\.js"><\/script>/);
  assert.match(html,/data-support-email="info@c4milo\.com"/);
  assert.match(html,/<ul class="store-downloads" data-downloads><\/ul>/);
  assert.match(html,/No email, or trouble installing\? Email <a href="mailto:info@c4milo\.com">info@c4milo\.com<\/a>/);
}));


