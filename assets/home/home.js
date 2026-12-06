/* Ayusha Health landing page.
   Without this file the page is complete: every step's text shows, and the app window shows its first screen.
   - Nav gets a solid background once you scroll.
   - Intro (wide screens, motion allowed): the photo pins, and scrolling moves the camera into the
     phone in the mother's hand; the app screen grows out of it to full size.
   - How it works: the app window stays put while the steps scroll past; the step nearest the
     middle of the free space is the active one, and the window shows its screen.
   - Sections fade up once as they come into view. */
(function () {
  const root = document.documentElement;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const nav = document.querySelector('[data-nav]');
  const intro = document.querySelector('[data-intro]');
  const photoImg = intro && intro.querySelector('[data-photo] img');
  const record = intro && intro.querySelector('.intro__record');
  const wide = window.matchMedia('(min-width: 1000px) and (min-height: 640px)');
  // Where the phone in her hand sits in the photo, as a fraction of the image, and its rough length.
  const PHONE_X = 0.496, PHONE_Y = 0.566, PHONE_LEN = 0.054, PHONE_TILT = -30;
  const PHONE_H = 620;
  const steps = [...document.querySelectorAll('.how__step')];
  const screens = [...document.querySelectorAll('.screen')];
  const stage = document.querySelector('.how__stage');
  const fitBox = document.querySelector('.device-fit');
  const device = document.querySelector('[data-device]');
  const url = document.querySelector('.device__url');
  const sideItems = [...document.querySelectorAll('.ui-side__item')];
  const DEVICE_W = 720;
  const DEVICE_H = 520;

  if (!reduced.matches) root.classList.add('has-motion');

  /* ── App window: scale the 720px layout to its column ── */
  function fit() {
    if (!fitBox || !device) return;
    const s = Math.min(1, fitBox.clientWidth / DEVICE_W);
    device.style.setProperty('--s', s.toFixed(4));
    fitBox.style.setProperty('--dh', Math.round(DEVICE_H * s) + 'px');
  }

  /* ── How it works ── */
  let active = -1;
  function setActive(i) {
    if (i === active) return;
    active = i;
    steps.forEach((s, k) => s.classList.toggle('is-active', k === i));
    screens.forEach((s, k) => s.classList.toggle('is-active', k === i));
    if (url && screens[i]) url.textContent = screens[i].dataset.url;
    sideItems.forEach(item => item.classList.toggle('is-on', item.dataset.navFor.split(' ').includes(String(i))));
  }

  function pickStep() {
    if (!steps.length) return;
    // On phones the window sits stuck at the top, so aim at the middle of the space below it.
    const stacked = window.innerWidth <= 900;
    const top = stacked && stage ? stage.getBoundingClientRect().bottom : 0;
    const line = top + (window.innerHeight - top) * (stacked ? 0.4 : 0.5);
    let best = 0;
    let bestDist = Infinity;
    steps.forEach((s, k) => {
      const r = s.getBoundingClientRect();
      const probe = stacked ? r.top + 60 : (r.top + r.bottom) / 2;
      const d = Math.abs(probe - line);
      if (d < bestDist) { bestDist = d; best = k; }
    });
    setActive(best);
  }

  /* ── Intro: camera moves into the phone ── */
  const clamp = v => Math.min(1, Math.max(0, v));
  const ease = v => (v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);
  let introLive = false;
  let introDark = false;

  let geo = null;
  function layoutIntro() {
    if (!introLive) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const iw = photoImg.naturalWidth || 2000, ih = photoImg.naturalHeight || 1104;
    const cs = Math.max(vw / iw, vh / ih);
    const px = (vw - iw * cs) * 0.44 + PHONE_X * iw * cs;
    const py = (vh - ih * cs) * 0.45 + PHONE_Y * ih * cs;
    const fx = vw * 0.66, fy = vh * 0.5;
    geo = { dx: px - fx, dy: py - fy, s0: (PHONE_LEN * iw * cs) / PHONE_H, pf: Math.min(1, (vh * 0.82) / PHONE_H) };
    intro.style.setProperty('--ox', px.toFixed(1) + 'px');
    intro.style.setProperty('--oy', py.toFixed(1) + 'px');
    intro.style.setProperty('--fx', fx.toFixed(1) + 'px');
  }

  function updateIntro() {
    if (!introLive || !geo) return;
    const r = intro.getBoundingClientRect();
    const p = clamp(-r.top / (r.height - window.innerHeight));
    const a = clamp(p / 0.14);                   // headline leaves
    const grow = ease(clamp(p / 0.22));          // the photo frame grows to fill the screen
    const zin = ease(clamp((p - 0.2) / 0.4));    // camera moves into her phone
    const lift = ease(clamp((p - 0.56) / 0.28)); // the app phone lifts out to full size
    const f = clamp((p - 0.8) / 0.16);           // record copy and notes arrive
    const zoom = 1 + 4.5 * zin;
    const lerp = (x, y, k) => x + (y - x) * k;
    const st = intro.style;
    st.setProperty('--a', a.toFixed(4));
    st.setProperty('--e', grow.toFixed(4));
    introDark = grow > 0.92;
    st.setProperty('--z', (zoom + 1.5 * lift).toFixed(4));
    st.setProperty('--sh', Math.min(0.95, 0.22 * zin + 0.73 * lift).toFixed(4));
    st.setProperty('--mx', (geo.dx * (1 - lift)).toFixed(1) + 'px');
    st.setProperty('--my', (geo.dy * (1 - lift)).toFixed(1) + 'px');
    st.setProperty('--mr', (PHONE_TILT * (1 - lift)).toFixed(2) + 'deg');
    st.setProperty('--ms', lerp(geo.s0 * zoom, geo.pf, lift).toFixed(4));
    st.setProperty('--mo', clamp((zin - 0.12) / 0.3).toFixed(4));
    st.setProperty('--f', f.toFixed(4));
    record.classList.toggle('is-ready', f > 0.6);
  }

  function chooseIntro() {
    const on = !!intro && wide.matches && !reduced.matches;
    if (on === introLive) return;
    introLive = on;
    root.classList.toggle('intro-live', on);
    if (!on && intro) intro.removeAttribute('style');
    layoutIntro();
    updateIntro();
  }

  /* ── Scroll ── */
  let ticking = false;
  function update() {
    ticking = false;
    updateIntro();
    // Light nav only while the dark, pinned part of the intro fills the screen.
    const over = introLive && introDark && intro.getBoundingClientRect().bottom >= window.innerHeight - 2;
    nav.classList.toggle('is-over', over);
    nav.classList.toggle('is-scrolled', !over && window.scrollY > 8);
    pickStep();
  }
  function onScroll() {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }

  /* ── Reveals ── */
  function startReveals() {
    const items = [...document.querySelectorAll('[data-reveal]')];
    if (reduced.matches || !('IntersectionObserver' in window)) return;
    // Anything already on screen shows at once, so nothing blinks out on load.
    items.forEach(el => { if (el.getBoundingClientRect().top < window.innerHeight * 0.92) el.classList.add('is-in'); });
    root.classList.add('reveal-on');
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        const siblings = [...e.target.parentElement.children].filter(c => c.hasAttribute('data-reveal'));
        const delay = Math.max(0, siblings.indexOf(e.target)) * 70;
        e.target.style.transitionDelay = delay + 'ms';
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    items.forEach(el => { if (!el.classList.contains('is-in')) io.observe(el); });
  }

  /* ── A link to #google opens that question ── */
  function openHashedDetails() {
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (target && target.tagName === 'DETAILS') target.open = true;
  }

  reduced.addEventListener('change', () => { root.classList.toggle('has-motion', !reduced.matches); chooseIntro(); update(); });
  wide.addEventListener('change', () => { chooseIntro(); update(); });
  if (photoImg && !photoImg.complete) photoImg.addEventListener('load', layoutIntro);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => { fit(); layoutIntro(); onScroll(); });
  window.addEventListener('hashchange', openHashedDetails);
  fit();
  chooseIntro();
  setActive(0);
  update();
  startReveals();
  openHashedDetails();
})();
