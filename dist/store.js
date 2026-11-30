// Store page: plugin cards fold open in place; "Explore the controls" opens a
// full-size plugin view with numbered labels. Without this script the cards
// still open (native <details>) and the screenshot links to the full image.

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function foldFor(id, root) {
  if (!id) return null;
  const article = root.getElementById?.(id);
  return article?.querySelector(':scope > details.store-fold') ?? null;
}

function mountFolds(root) {
  const openById = id => {
    const fold = foldFor(id, root);
    if (fold && !fold.open) fold.open = true;
  };
  const fromHash = () => openById(decodeURIComponent(location.hash.slice(1)));
  // Index links jump to a card; open it on the way, even if the hash is unchanged.
  for (const link of root.querySelectorAll('.store-index-link[href^="#"]')) {
    link.addEventListener('click', () => openById(link.getAttribute('href').slice(1)));
  }
  addEventListener('hashchange', fromHash);
  fromHash();
  // Opening one card closes another; keep the opened card's top in view.
  for (const fold of root.querySelectorAll('details.store-fold')) {
    fold.addEventListener('toggle', () => {
      if (!fold.open) return;
      const summary = fold.querySelector('summary');
      requestAnimationFrame(() => {
        // Instant manual scroll: on this zoomed page Safari sends smooth scrolls and
        // scrollIntoView to the wrong place. The card above has already collapsed.
        const top = summary.getBoundingClientRect().top;
        if (top < 0) scrollBy({ top: top - 16, behavior: 'instant' });
      });
    });
  }
}

function mountViewer(dialog) {
  const stage = dialog.querySelector('[data-viewer-stage]');
  const spots = [...dialog.querySelectorAll('.store-spot')];
  const count = dialog.querySelector('[data-viewer-count]');
  const label = dialog.querySelector('[data-viewer-label]');
  const desc = dialog.querySelector('[data-viewer-desc]');
  let current = -1;
  let opener = null;

  const select = (index, { scroll = true } = {}) => {
    if (!spots.length) return;
    current = (index + spots.length) % spots.length;
    spots.forEach((spot, i) => spot.setAttribute('aria-pressed', String(i === current)));
    const spot = spots[current];
    count.textContent = `${current + 1}/${spots.length}`;
    label.textContent = spot.dataset.label;
    desc.textContent = spot.dataset.text;
    const pannable = stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1;
    if (scroll && pannable) {
      const s = spot.getBoundingClientRect();
      const st = stage.getBoundingClientRect();
      stage.scrollBy({
        left: (s.left + s.width / 2) - (st.left + st.width / 2),
        top: (s.top + s.height / 2) - (st.top + st.height / 2),
        behavior: reducedMotion() ? 'auto' : 'smooth',
      });
    }
  };

  spots.forEach((spot, i) => spot.addEventListener('click', () => select(i)));
  for (const step of dialog.querySelectorAll('[data-viewer-step]')) {
    step.addEventListener('click', () => select(current + Number(step.dataset.viewerStep)));
  }
  dialog.querySelector('[data-viewer-close]')?.addEventListener('click', () => dialog.close());
  // Tap on the dimmed area outside the panel closes it.
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    select(current + (event.key === 'ArrowRight' ? 1 : -1));
    spots[current].focus({ preventScroll: true });
  });
  dialog.addEventListener('close', () => { opener?.focus({ preventScroll: true }); opener = null; });

  return {
    open(trigger) {
      opener = trigger;
      dialog.showModal();
      stage.scrollTo(0, 0);
      select(current < 0 ? 0 : current, { scroll: false });
      // Wait for layout so panning lands on the selected label.
      // Start on the selected label so arrow keys work at once.
      spots[current]?.focus({ preventScroll: true });
      requestAnimationFrame(() => select(current));
    },
  };
}

export function mountStore(root = document) {
  mountFolds(root);
  const canDialog = typeof globalThis.HTMLDialogElement?.prototype?.showModal === 'function';
  if (!canDialog) return;
  const viewers = new Map();
  for (const dialog of root.querySelectorAll('dialog[data-store-viewer]')) viewers.set(dialog.id, mountViewer(dialog));
  for (const trigger of root.querySelectorAll('[data-viewer-open]')) {
    const viewer = viewers.get(trigger.dataset.viewerOpen);
    if (!viewer) continue;
    trigger.hidden = false;
    if (trigger.matches('a')) trigger.setAttribute('aria-label', `Explore the controls of ${trigger.closest('.store-product')?.querySelector('h2')?.textContent ?? 'this plugin'}`);
    trigger.addEventListener('click', event => {
      event.preventDefault();
      viewer.open(trigger);
    });
  }
}

if (typeof document !== 'undefined' && document.querySelector('.store-page')) mountStore();
