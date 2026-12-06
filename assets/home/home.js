/* Ayusha Health landing page: the card opens as you scroll.
   Without this file (or with reduced motion) the page is complete and static.
   .is-live   wide screens: the cover hinges open, then five steps play in a pinned spread
   .is-reveal phones: each step plays once as it scrolls into view */
(function () {
  const root = document.documentElement;
  const stage = document.querySelector('[data-stage]');
  if (!stage) return;
  const cover = stage.querySelector('[data-cover]');
  const steps = [...stage.querySelectorAll('[data-step]')];
  const buttons = [...stage.querySelectorAll('[data-goto]')];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wide = window.matchMedia('(min-width: 1000px) and (min-height: 640px)');

  const OPEN_VH = 80;     // scroll used by the cover opening
  const STEP_VH = 130;    // scroll per step
  const TAIL_VH = 40;     // a pause on the last step before the page moves on
  const stageVh = 100 + OPEN_VH + steps.length * STEP_VH + TAIL_VH;

  const beatsOf = step => [...step.querySelectorAll('[data-beat]')];
  // data-lag: a value lands one beat after its source line is highlighted.
  const beatOf = el => Number(el.dataset.beat) + (el.hasAttribute('data-lag') ? 1 : 0);
  const maxBeat = step => Math.max(0, ...beatsOf(step).map(beatOf));

  function setBeats(step, now) {
    beatsOf(step).forEach(el => {
      const b = beatOf(el);
      el.classList.toggle('on', b <= now);
      el.classList.toggle('now', b === now);
    });
    const max = maxBeat(step) || 1;
    step.style.setProperty('--draw', Math.min(1, now / max));
  }

  /* ── Cover: the sample entry types itself in, then the stamp lands ── */
  function typeCover() {
    const fields = [...document.querySelectorAll('.card-form [data-type]')];
    const stamp = document.querySelector('[data-stamp]');
    const texts = fields.map(f => f.textContent);
    fields.forEach(f => { f.textContent = ''; });
    stamp.classList.add('is-waiting');
    let i = 0;
    const next = () => {
      if (i >= fields.length) {
        stamp.classList.remove('is-waiting');
        stamp.classList.add('is-landing');
        return;
      }
      const field = fields[i];
      const text = texts[i];
      let n = 0;
      const tick = () => {
        n += 1;
        field.textContent = text.slice(0, n);
        if (n < text.length) setTimeout(tick, 28);
        else { i += 1; setTimeout(next, 140); }
      };
      tick();
    };
    setTimeout(next, 450);
  }

  /* ── Live: pinned scroll story ── */
  let live = false;
  let ticking = false;
  let current = -1;

  function stageTop() { return stage.getBoundingClientRect().top + window.scrollY; }
  function vh() { return window.innerHeight / 100; }

  function update() {
    ticking = false;
    if (!live) return;
    const scrolled = window.scrollY - stageTop();
    const unit = vh();
    const open = Math.min(1, Math.max(0, scrolled / (OPEN_VH * unit)));
    stage.style.setProperty('--open', open.toFixed(4));
    cover.classList.toggle('is-gone', open >= 0.999);
    cover.inert = open > 0.5;

    const inSteps = scrolled - OPEN_VH * unit;
    const index = Math.min(steps.length - 1, Math.max(0, Math.floor(inSteps / (STEP_VH * unit))));
    const t = inSteps < 0 ? 0 : Math.min(1, (inSteps - index * STEP_VH * unit) / (STEP_VH * unit * 0.8));

    if (index !== current) {
      steps.forEach((s, i) => {
        s.classList.toggle('is-active', i === index);
        s.setAttribute('aria-hidden', i === index ? 'false' : 'true');
      });
      buttons.forEach((b, i) => {
        b.classList.toggle('is-active', i === index);
        b.classList.toggle('is-done', i < index);
        if (i === index) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      });
      current = index;
    }
    const step = steps[index];
    const max = maxBeat(step);
    // Beats land one by one through the first 80% of the step's scroll.
    const now = open < 1 || t <= 0.06 ? 0 : Math.min(max, Math.ceil((t - 0.06) / 0.8 * max));
    setBeats(step, now);
    if (index === steps.length - 1 && t >= 1) buttons[index].classList.add('is-done');
  }

  function onScroll() {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }

  function scrollToStep(i) {
    const unit = vh();
    const y = stageTop() + OPEN_VH * unit + i * STEP_VH * unit + STEP_VH * unit * 0.85;
    window.scrollTo({ top: y, behavior: 'smooth' });
  }

  function startLive() {
    live = true;
    root.classList.add('is-live');
    root.classList.remove('is-reveal');
    stage.style.setProperty('--stage-h', stageVh + 'vh');
    current = -1;
    update();
  }

  function stopLive() {
    live = false;
    root.classList.remove('is-live');
    cover.inert = false;
    cover.classList.remove('is-gone');
    steps.forEach(s => { s.classList.remove('is-active'); s.removeAttribute('aria-hidden'); });
  }

  /* ── Reveal: each step plays once on entering the view ── */
  let observer = null;
  function startReveal() {
    root.classList.add('is-reveal');
    steps.forEach(s => setBeats(s, 0));
    // Steps are taller than a phone screen, so watch the app window, not the whole step.
    const played = new Set();
    observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const step = entry.target.closest('[data-step]');
        observer.unobserve(entry.target);
        if (played.has(step)) return;
        played.add(step);
        const max = maxBeat(step);
        for (let b = 1; b <= max; b++) setTimeout(() => setBeats(step, b), 260 * b);
      });
    }, { threshold: 0.3 });
    steps.forEach(s => observer.observe(s.querySelector('.step__app')));
  }

  function showAll() {
    if (observer) { observer.disconnect(); observer = null; }
    root.classList.remove('is-reveal');
    steps.forEach(s => setBeats(s, 99));
  }

  function choose() {
    if (reduced.matches) { stopLive(); showAll(); return; }
    if (wide.matches) { if (!live) { showAll(); startLive(); } }
    else { if (live) stopLive(); if (!observer) startReveal(); }
  }

  buttons.forEach((b, i) => b.addEventListener('click', () => scrollToStep(i)));
  document.querySelectorAll('a[href="#how"]').forEach(a => a.addEventListener('click', e => {
    if (!live) return;
    e.preventDefault();
    scrollToStep(0);
  }));

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  reduced.addEventListener('change', choose);
  wide.addEventListener('change', choose);
  choose();
  if (!reduced.matches) typeCover();
})();
