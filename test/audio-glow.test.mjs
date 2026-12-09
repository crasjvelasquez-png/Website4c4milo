import test from 'node:test';
import assert from 'node:assert/strict';
import { extractBassEnergy, extractTrebleEnergy, createBlobState, stepBlob, mountAudioGlow, tapAudioGlow } from '../public/audio-glow.js';

function createFakeDom({ hidden = false, reducedMotion = false, lighterEffects = false } = {}) {
  const listeners = new Map();
  const mqListeners = [];
  const createElement = tag => {
    const attrs = new Map();
    const children = [];
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      style: {},
      children,
      parentNode: null,
      setAttribute(name, value) { attrs.set(name, String(value)); },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
      appendChild(child) { child.parentNode = el; children.push(child); return child; },
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); }
      }
    };
    return el;
  };
  const body = createElement('body');
  if (lighterEffects) body.classList.add('lighter-effects');

  const doc = {
    hidden,
    body,
    createElement,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    dispatch(type) {
      for (const fn of listeners.get(type) ?? []) fn();
    }
  };

  const mq = {
    matches: reducedMotion,
    addEventListener(type, fn) { if (type === 'change') mqListeners.push(fn); },
    setMatches(next) {
      mq.matches = next;
      for (const fn of mqListeners) fn({ matches: next });
    }
  };

  const win = {
    matchMedia() { return mq; }
  };

  let nextId = 1;
  const scheduled = new Map();
  const raf = fn => {
    const id = nextId++;
    scheduled.set(id, fn);
    return id;
  };
  const caf = id => {
    scheduled.delete(id);
  };
  const flushFrame = now => {
    const entries = [...scheduled.entries()];
    scheduled.clear();
    for (const [, fn] of entries) fn(now);
    return entries.length;
  };

  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame
  };

  globalThis.document = doc;
  globalThis.window = win;
  globalThis.requestAnimationFrame = raf;
  globalThis.cancelAnimationFrame = caf;

  const restore = () => {
    globalThis.document = prev.document;
    globalThis.window = prev.window;
    globalThis.requestAnimationFrame = prev.requestAnimationFrame;
    globalThis.cancelAnimationFrame = prev.cancelAnimationFrame;
  };

  return { doc, body, mq, scheduled, flushFrame, restore };
}

function createAudioFixture(fillBins) {
  const connections = [];
  const analyser = {
    fftSize: 0,
    smoothingTimeConstant: 0,
    frequencyBinCount: 64,
    connect(target) { connections.push(['analyser', target]); },
    getByteFrequencyData(target) {
      target.fill(0);
      fillBins(target);
    }
  };
  const sourceNode = {
    connect(target) { connections.push(['source', target]); }
  };
  const context = {
    createAnalyser() { return analyser; }
  };
  return { context, sourceNode, analyser, connections };
}

test('extractBassEnergy handles empty, silent, bass-heavy, and high-only bins', () => {
  assert.equal(extractBassEnergy(null), 0);
  assert.equal(extractBassEnergy(new Uint8Array(0)), 0);
  assert.equal(extractBassEnergy(new Uint8Array(64)), 0);

  const fullBass = new Uint8Array(64);
  fullBass[0] = 255;
  fullBass[1] = 255;
  fullBass[2] = 255;
  assert.equal(extractBassEnergy(fullBass), 1);

  const bin0Only = new Uint8Array(64);
  bin0Only[0] = 255;
  const bin2Only = new Uint8Array(64);
  bin2Only[2] = 255;
  assert.ok(extractBassEnergy(bin0Only) > extractBassEnergy(bin2Only));

  const highOnly = new Uint8Array(64);
  for (let i = 3; i < 64; i++) highOnly[i] = 255;
  assert.equal(extractBassEnergy(highOnly), 0);
});

test('createBlobState distributes positions across zones with staggered phases and alternating variants', () => {
  const blobs = Array.from({ length: 5 }, (_, i) => createBlobState(i, 5, () => 0.5));
  for (let i = 0; i < blobs.length; i++) {
    const b = blobs[i];
    assert.ok(b.x >= 5 && b.x <= 95);
    assert.ok(b.y >= 5 && b.y <= 95);
    assert.ok(b.rot >= -35 && b.rot <= 35);
    assert.ok(b.baseScale >= 0.85 && b.baseScale <= 1.18);
    assert.ok(b.duration >= 5.5 && b.duration <= 9.5);
    assert.equal(b.phase, i / 5);
    assert.equal(b.variant, i % 2 === 0 ? 'a' : 'b');
  }
  const uniquePositions = new Set(blobs.map(b => `${b.x},${b.y}`));
  assert.equal(uniquePositions.size, 5);
});

test('stepBlob fades with bass and re-randomizes position only when wrapping at opacity 0', () => {
  const blob = { x: 10, y: 12, rot: 5, baseScale: 1, phase: 0, duration: 10, variant: 'a' };
  let rngCalls = 0;
  const rng = () => { rngCalls++; return 0.75; };

  // Advance to midpoint (phase 0.5): visible, position MUST NOT change.
  const mid = stepBlob(blob, 5, 0.8, rng);
  assert.equal(rngCalls, 0);
  assert.equal(blob.x, 10);
  assert.equal(blob.y, 12);
  assert.equal(mid.wrapped, false);
  assert.ok(mid.opacity > 0.5 && mid.opacity <= 0.95);
  assert.ok(mid.scale > blob.baseScale);

  // Advance to 0.99: still visible, position MUST NOT change.
  const nearEnd = stepBlob(blob, 4.9, 0.8, rng);
  assert.equal(rngCalls, 0);
  assert.equal(blob.x, 10);
  assert.equal(blob.y, 12);
  assert.ok(nearEnd.opacity < mid.opacity);

  // Advance past 1.0: wraps to phase 0 (invisible) and re-randomizes position.
  const wrapped = stepBlob(blob, 0.2, 0.8, rng);
  assert.equal(wrapped.wrapped, true);
  assert.equal(blob.phase, 0);
  assert.equal(wrapped.opacity, 0);
  assert.ok(rngCalls > 0);
  assert.notEqual(blob.x, 10);
  assert.notEqual(blob.y, 12);
});

test('tapAudioGlow returns a safe no-op for contexts without createAnalyser and never connects analyser inline', () => {
  const noop1 = tapAudioGlow({}, { connect() {} });
  assert.doesNotThrow(() => { noop1.start(); noop1.stop(); });
  const noop2 = tapAudioGlow(null, null);
  assert.doesNotThrow(() => { noop2.start(); noop2.stop(); });

  const fixture = createAudioFixture(() => {});
  const handle = tapAudioGlow(fixture.context, fixture.sourceNode);
  assert.equal(fixture.analyser.fftSize, 128);
  assert.equal(fixture.analyser.smoothingTimeConstant, 0.76);
  assert.deepEqual(fixture.connections, [['source', fixture.analyser]]);
  handle.stop();
});

test('mountAudioGlow and tapAudioGlow animate on start, fade out and stop rAF on stop', () => {
  const env = createFakeDom();
  try {
    const field = mountAudioGlow();
    assert.ok(field);
    assert.equal(field.getAttribute('aria-hidden'), 'true');
    assert.equal(field.getAttribute('data-glow-field'), '');
    assert.equal(field.children.length, 5);
    assert.equal(mountAudioGlow(), field);
    assert.equal(env.body.children.length, 1);

    let level = 220;
    const audio = createAudioFixture(bins => {
      bins[0] = level;
      bins[1] = level;
      bins[2] = level;
    });
    const glow = tapAudioGlow(audio.context, audio.sourceNode);

    // Idle before start: no rAF scheduled.
    assert.equal(env.scheduled.size, 0);

    glow.start();
    assert.equal(env.scheduled.size, 1);

    // Advance several 40ms frames so presence ramps up and blobs illuminate.
    let t = 100;
    for (let i = 0; i < 8; i++) {
      env.flushFrame(t);
      t += 40;
    }
    const maxOpacityWhilePlaying = Math.max(...field.children.map(el => Number(el.style.opacity)));
    assert.ok(maxOpacityWhilePlaying > 0.05, `expected visible glow, got ${maxOpacityWhilePlaying}`);

    // Throttle check: a frame 10ms later should reschedule without writing new opacity.
    const snapshot = field.children.map(el => el.style.opacity);
    env.flushFrame(t - 30);
    assert.deepEqual(field.children.map(el => el.style.opacity), snapshot);

    // Stop: smoothly fades out to 0 and stops scheduling rAF completely.
    glow.stop();
    for (let i = 0; i < 40 && env.scheduled.size > 0; i++) {
      t += 50;
      env.flushFrame(t);
    }
    assert.equal(env.scheduled.size, 0, 'rAF loop should stop completely once faded out');
    for (const el of field.children) {
      assert.equal(el.style.opacity, '0');
    }
  } finally {
    env.restore();
  }
});

test('mountAudioGlow skips blobs 4-5 when body has lighter-effects', () => {
  const env = createFakeDom({ lighterEffects: true });
  try {
    const field = mountAudioGlow();
    const audio = createAudioFixture(bins => { bins[0] = 240; bins[1] = 240; });
    const glow = tapAudioGlow(audio.context, audio.sourceNode);
    glow.start();
    let t = 100;
    for (let i = 0; i < 10; i++) {
      env.flushFrame(t);
      t += 40;
    }
    assert.ok(Number(field.children[1].style.opacity) > 0);
    assert.equal(field.children[3].style.opacity, '0');
    assert.equal(field.children[4].style.opacity, '0');
    glow.stop();
  } finally {
    env.restore();
  }
});

test('mountAudioGlow pauses rAF when document is hidden and resumes when visible', () => {
  const env = createFakeDom();
  try {
    mountAudioGlow();
    const audio = createAudioFixture(bins => { bins[0] = 200; });
    const glow = tapAudioGlow(audio.context, audio.sourceNode);

    glow.start();
    assert.equal(env.scheduled.size, 1);

    env.doc.hidden = true;
    env.doc.dispatch('visibilitychange');
    assert.equal(env.scheduled.size, 0);

    env.doc.hidden = false;
    env.doc.dispatch('visibilitychange');
    assert.equal(env.scheduled.size, 1);

    glow.stop();
  } finally {
    env.restore();
  }
});

test('mountAudioGlow stays disabled under prefers-reduced-motion: reduce', () => {
  const env = createFakeDom({ reducedMotion: true });
  try {
    const field = mountAudioGlow();
    const audio = createAudioFixture(bins => { bins[0] = 255; bins[1] = 255; });
    const glow = tapAudioGlow(audio.context, audio.sourceNode);

    glow.start();
    assert.equal(env.scheduled.size, 0);
    for (const el of field.children) assert.equal(el.style.opacity, '0');

    // Disabling reduced motion while active starts animation; re-enabling stops and clears it.
    env.mq.setMatches(false);
    assert.equal(env.scheduled.size, 1);
    env.flushFrame(100);
    env.flushFrame(140);
    env.flushFrame(180);

    env.mq.setMatches(true);
    assert.equal(env.scheduled.size, 0);
    for (const el of field.children) assert.equal(el.style.opacity, '0');

    glow.stop();
  } finally {
    env.restore();
  }
});

test('extractTrebleEnergy reads the high bins only and adds a small shimmer to opacity', () => {
  const bins = new Uint8Array(64);
  assert.equal(extractTrebleEnergy(bins), 0);
  bins.fill(255, 0, 8);
  assert.equal(extractTrebleEnergy(bins), 0);
  bins.fill(255, 11, 38);
  assert.ok(extractTrebleEnergy(bins) > 0.9);
  const a = { x: 50, y: 50, rot: 0, baseScale: 1, phase: 0, duration: 10, variant: 'a' };
  const b = { ...a };
  const plain = stepBlob(a, 5, 0.5, () => 0.5, 0);
  const sparkle = stepBlob(b, 5, 0.5, () => 0.5, 1);
  assert.ok(sparkle.opacity > plain.opacity);
  assert.ok(sparkle.opacity - plain.opacity <= 0.2);
});
