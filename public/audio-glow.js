const BLOB_COUNT = 5;
const FRAME_INTERVAL = 33;
const PEAK_FLOOR = 0.35;
const PEAK_DECAY = 0.08;

// Blob centres in viewport percent. Five spread zones so initial blobs never clump.
const X_RANGE = [5, 95];
const Y_RANGE = [5, 95];
const ZONES = [
  { x: [5, 35], y: [5, 35] },
  { x: [65, 95], y: [5, 35] },
  { x: [5, 35], y: [65, 95] },
  { x: [65, 95], y: [65, 95] },
  { x: [35, 65], y: [35, 65] }
];

function lerp(min, max, t) {
  return min + (max - min) * t;
}

export function extractBassEnergy(bins) {
  if (!bins || !bins.length) return 0;
  const b0 = bins[0] || 0;
  const b1 = bins.length > 1 ? (bins[1] || 0) : 0;
  const b2 = bins.length > 2 ? (bins[2] || 0) : 0;
  const weighted = b0 * 0.45 + b1 * 0.35 + b2 * 0.2;
  return Math.max(0, Math.min(1, weighted / 255));
}

// Highs (roughly 4-14 kHz at fftSize 128) add a light shimmer on top of the bass swell.
export function extractTrebleEnergy(bins) {
  if (!bins || bins.length < 12) return 0;
  const start = Math.floor(bins.length * 0.18);
  const end = Math.floor(bins.length * 0.6);
  let sum = 0;
  for (let i = start; i < end; i++) sum += bins[i] || 0;
  return Math.max(0, Math.min(1, sum / ((end - start) * 255)));
}

export function createBlobState(index, total = BLOB_COUNT, rng = Math.random) {
  const zone = ZONES[index % ZONES.length];
  return {
    x: lerp(zone.x[0], zone.x[1], rng()),
    y: lerp(zone.y[0], zone.y[1], rng()),
    rot: lerp(-35, 35, rng()),
    baseScale: lerp(0.85, 1.18, rng()),
    phase: total > 0 ? (index % total) / total : 0,
    duration: lerp(5.5, 9.5, rng()),
    variant: index % 2 === 0 ? 'a' : 'b'
  };
}

export function stepBlob(blob, dt, bass, rng = Math.random, treble = 0) {
  const safeBass = Math.max(0, Math.min(1, Number(bass) || 0));
  const safeTreble = Math.max(0, Math.min(1, Number(treble) || 0));
  blob.phase += dt / blob.duration;
  let wrapped = false;
  if (blob.phase >= 1) {
    blob.phase = 0;
    blob.x = lerp(X_RANGE[0], X_RANGE[1], rng());
    blob.y = lerp(Y_RANGE[0], Y_RANGE[1], rng());
    blob.rot = lerp(-35, 35, rng());
    blob.baseScale = lerp(0.85, 1.18, rng());
    blob.duration = lerp(5.5, 9.5, rng());
    wrapped = true;
  }
  const breath = Math.max(0, Math.sin(blob.phase * Math.PI));
  const opacity = Math.max(0, Math.min(0.95, breath * (0.26 + safeBass * 0.46 + safeTreble * 0.18)));
  const scale = blob.baseScale + safeBass * 0.18;
  return { opacity, scale, breath, wrapped };
}

let field = null;
let blobs = [];
let activeSource = null;
let rafId = null;
let lastWriteTime = 0;
let smoothedBass = 0;
let smoothedTreble = 0;
let treblePeak = PEAK_FLOOR;
let runningPeak = PEAK_FLOOR;
let presence = 0;
let reducedMotion = false;
let reducedQuery = null;
let boundDocument = null;

function cancelLoop() {
  if (rafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(rafId);
  }
  rafId = null;
  lastWriteTime = 0;
}

function clearBlobs() {
  for (const { el } of blobs) {
    el.style.opacity = '0';
  }
}

function writeBlobTransform(el, state, scale) {
  el.style.transform = `translate3d(${state.x.toFixed(2)}vw, ${state.y.toFixed(2)}vh, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
}

function isHidden() {
  return Boolean(typeof document !== 'undefined' && document.hidden);
}

function tick(now) {
  rafId = null;
  if (reducedMotion || isHidden()) {
    lastWriteTime = 0;
    return;
  }
  const timestamp = typeof now === 'number' ? now : performance.now();
  if (lastWriteTime && (timestamp - lastWriteTime) < FRAME_INTERVAL) {
    rafId = requestAnimationFrame(tick);
    return;
  }
  const dt = lastWriteTime ? Math.min(0.1, Math.max(0.001, (timestamp - lastWriteTime) / 1000)) : 1 / 30;
  lastWriteTime = timestamp;

  if (activeSource) {
    activeSource.analyser.getByteFrequencyData(activeSource.bins);
    const rawBass = extractBassEnergy(activeSource.bins);
    runningPeak = Math.max(PEAK_FLOOR, runningPeak - dt * PEAK_DECAY, rawBass);
    const normalizedBass = Math.min(1, rawBass / runningPeak);
    const rate = normalizedBass > smoothedBass ? 14 : 5;
    smoothedBass += (normalizedBass - smoothedBass) * Math.min(1, dt * rate);
    const rawTreble = extractTrebleEnergy(activeSource.bins);
    treblePeak = Math.max(0.15, treblePeak - dt * PEAK_DECAY, rawTreble);
    const normalizedTreble = Math.min(1, rawTreble / treblePeak);
    // Faster than the bass so highs read as a quick sparkle, not a swell.
    const trebleRate = normalizedTreble > smoothedTreble ? 22 : 9;
    smoothedTreble += (normalizedTreble - smoothedTreble) * Math.min(1, dt * trebleRate);
    presence = Math.min(1, presence + dt * 2.5);
  } else {
    smoothedBass = Math.max(0, smoothedBass - dt * 3);
    smoothedTreble = Math.max(0, smoothedTreble - dt * 4);
    presence = Math.max(0, presence - dt * 1.6);
  }

  const lighter = Boolean(typeof document !== 'undefined' && document.body?.classList?.contains?.('lighter-effects'));
  for (let i = 0; i < blobs.length; i++) {
    const { el, state } = blobs[i];
    if ((lighter && i >= 3) || el.style.display === 'none') continue;
    const { opacity, scale } = stepBlob(state, dt, smoothedBass, Math.random, smoothedTreble);
    const finalOpacity = opacity * presence;
    writeBlobTransform(el, state, scale);
    el.style.opacity = finalOpacity <= 0.001 ? '0' : finalOpacity.toFixed(3);
  }

  if (!activeSource && presence <= 0.001) {
    presence = 0;
    smoothedBass = 0;
    lastWriteTime = 0;
    clearBlobs();
    return;
  }
  rafId = requestAnimationFrame(tick);
}

function ensureLoop() {
  if (rafId !== null || reducedMotion || isHidden() || !blobs.length || typeof requestAnimationFrame !== 'function') return;
  lastWriteTime = 0;
  rafId = requestAnimationFrame(tick);
}

function onVisibilityChange() {
  if (isHidden()) {
    cancelLoop();
  } else if (activeSource && !reducedMotion) {
    ensureLoop();
  }
}

function onReducedMotionChange() {
  reducedMotion = Boolean(reducedQuery?.matches);
  if (reducedMotion) {
    cancelLoop();
    presence = 0;
    smoothedBass = 0;
    clearBlobs();
  } else if (activeSource && !isHidden()) {
    ensureLoop();
  }
}

export function mountAudioGlow() {
  if (typeof document === 'undefined' || !document.body) return null;
  if (field && field.parentNode === document.body && boundDocument === document) return field;

  cancelLoop();
  activeSource = null;
  smoothedBass = 0;
  runningPeak = PEAK_FLOOR;
  presence = 0;

  const container = document.createElement('div');
  container.className = 'glow-field';
  container.setAttribute('data-glow-field', '');
  container.setAttribute('aria-hidden', 'true');

  blobs = [];
  for (let i = 0; i < BLOB_COUNT; i++) {
    const state = createBlobState(i, BLOB_COUNT);
    const el = document.createElement('span');
    el.className = `glow-blob glow-blob-${state.variant}`;
    el.style.opacity = '0';
    writeBlobTransform(el, state, state.baseScale);
    container.appendChild(el);
    blobs.push({ el, state });
  }

  document.body.appendChild(container);
  field = container;
  boundDocument = document;

  document.addEventListener('visibilitychange', onVisibilityChange);

  reducedQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  reducedMotion = Boolean(reducedQuery?.matches);
  if (reducedQuery) {
    if (typeof reducedQuery.addEventListener === 'function') reducedQuery.addEventListener('change', onReducedMotionChange);
    else if (typeof reducedQuery.addListener === 'function') reducedQuery.addListener(onReducedMotionChange);
  }

  return field;
}

export function tapAudioGlow(context, sourceNode) {
  if (typeof context?.createAnalyser !== 'function' || typeof sourceNode?.connect !== 'function') {
    return { start() {}, stop() {} };
  }
  const analyser = context.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.76;
  sourceNode.connect(analyser);
  const bins = new Uint8Array(analyser.frequencyBinCount || 64);
  const source = { analyser, bins };

  return {
    start() {
      activeSource = source;
      if (!reducedMotion && !isHidden()) ensureLoop();
    },
    stop() {
      if (activeSource !== source) return;
      activeSource = null;
      if (reducedMotion || isHidden()) {
        cancelLoop();
        presence = 0;
        smoothedBass = 0;
        clearBlobs();
      }
    }
  };
}
