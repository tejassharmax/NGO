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
  const phoneWrap = intro && intro.querySelector('[data-phone]');
  const wide = window.matchMedia('(min-width: 1000px) and (min-height: 640px)');
  // The photo has her hands empty: the phone is our own object, placed in her hands in 3D.
  // Positions are on the 2000 × 1104 photo.
  const PHOTO_W = 2000, PHOTO_H = 1104;
  // Centre, height and turn of the phone in her hands, matched to the real phone in the original photo:
  // its back to the camera, the screen toward her face, leaning back with the top to the right.
  // Fitted to the real phone's outline (top rim, both sides) in family-phone.jpg.
  const POSE = { x: 983, y: 608.5, h: 92, rz: 45.8, rx: -47.3, ry: 235.5 };
  const HAND_AT = [880, 595]; // family-hand.png (200 × 130): her fingers, cut from the photo, in front of the phone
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
  const sine = v => 0.5 - Math.cos(Math.PI * v) / 2; // gentler ends, so overlapping moves read as one
  let introLive = false;
  let introDark = false;

  let geo = null;
  function layoutIntro() {
    if (!introLive) return;
    // The pinned box, not the window: on Windows the scrollbar takes ~16px, and the photo, the phone
    // and her fingers must all be placed in the same box or the fingers drift off her hands.
    const box = intro.querySelector('.intro__pin');
    const vw = box.clientWidth || window.innerWidth, vh = box.clientHeight || window.innerHeight;
    const frame = intro.querySelector('.intro__frame');
    // The frame's insets are linear in --e, so its box at any --e is a blend of the box at 0 and the screen.
    const e = intro.style.getPropertyValue('--e');
    intro.style.setProperty('--e', '0');
    const r0 = frame.getBoundingClientRect();
    intro.style.setProperty('--e', e);
    const w = phoneWrap.offsetWidth || 300, h = phoneWrap.offsetHeight || 620;
    const pin = intro.querySelector('.intro__pin').getBoundingClientRect();
    const pf = Math.min(1, (vh * 0.82) / h);
    // Where the phone ends up: right of the copy, but never so far that its notes run off the screen.
    const reach = Math.max(w, ...[...phoneWrap.querySelectorAll('.float')].map(f => f.offsetLeft + f.offsetWidth));
    geo = { vw, vh, r0: [r0.left - pin.left, r0.top - pin.top, r0.width, r0.height], w, h,
      iw: photoImg.naturalWidth || PHOTO_W, ih: photoImg.naturalHeight || PHOTO_H,
      pf, endX: Math.min(vw * 0.66, vw - 24 - (reach - w / 2) * pf) };
    if (shown !== null) render(shown);
  }

  // Scroll sets where the intro should be; the drawn state eases toward it every frame, so a
  // mouse wheel's steps become one continuous camera move.
  let shown = null, target = 0, raf = 0, lastT = 0;
  function updateIntro() {
    if (!introLive || !geo) return;
    const r = intro.getBoundingClientRect();
    target = clamp(-r.top / (r.height - window.innerHeight));
    if (shown === null) { shown = target; render(shown); }
    if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(step); }
  }
  function step(t) {
    const dt = Math.min(64, Math.max(0, t - lastT));
    lastT = t;
    shown += (target - shown) * (1 - Math.exp(-dt / 120));
    if (Math.abs(target - shown) < 0.0003) shown = target;
    render(shown);
    raf = shown !== target ? requestAnimationFrame(step) : 0;
    syncNav();
  }

  const lerp = (x, y, k) => x + (y - x) * k;
  const px = v => v.toFixed(2) + 'px';
  function render(p) {
    if (!introLive || !geo) return;
    const g = geo;
    const a = clamp(p / 0.14);                    // headline leaves
    const grow = ease(clamp(p / 0.22));           // the photo frame grows to fill the screen
    const zin = sine(clamp((p - 0.12) / 0.5));    // camera moves in on her hands, still moving as it lifts
    const dark = sine(clamp((p - 0.42) / 0.18));  // the room falls away before the phone leaves her hands
    const lift = ease(clamp((p - 0.5) / 0.34));   // the phone rises out of her hands and turns to face you
    const f = clamp((p - 0.8) / 0.16);            // record copy and notes arrive
    const zoom = 1 + 2.8 * zin + 0.5 * lift;      // no further than the photo stays sharp
    const st = intro.style;
    st.setProperty('--a', a.toFixed(4));
    st.setProperty('--e', grow.toFixed(4));
    introDark = grow > 0.92;

    // The photo's box right now, and where a point of the photo lands on screen (object-position 44% 45%).
    const L = lerp(g.r0[0], 0, grow), T = lerp(g.r0[1], 0, grow);
    const W = lerp(g.r0[2], g.vw, grow), H = lerp(g.r0[3], g.vh, grow);
    const fit = Math.max(W / g.iw, H / g.ih);             // natural image px → screen px
    const cs = fit * (g.iw / PHOTO_W);                    // photo-map px (2000 wide) → screen px
    const offX = L + (W - g.iw * fit) * 0.44, offY = T + (H - g.ih * fit) * 0.45;
    const flat = (x, y) => [offX + x * cs, offY + y * cs];
    // The camera zooms on the phone: it stays put while the room grows around it.
    const [ox, oy] = flat(POSE.x, POSE.y);
    const on = (x, y) => { const [sx, sy] = flat(x, y); return [ox + (sx - ox) * zoom, oy + (sy - oy) * zoom]; };
    st.setProperty('--z', zoom.toFixed(4));
    st.setProperty('--ox', px(ox - L));
    st.setProperty('--oy', px(oy - T));
    st.setProperty('--sh', Math.min(0.97, 0.14 * zin + 0.83 * dark).toFixed(4));

    // The phone: in her hands, then up and turned around to face you, to the right of the copy.
    const s0 = (POSE.h * cs * zoom) / g.h;
    const tx = lerp(ox, g.endX, lift), ty = lerp(oy, g.vh * 0.5, lift);
    const sc = lerp(s0, g.pf, lift);
    const rz = POSE.rz * (1 - lift);
    const rx = POSE.rx * (1 - lift);
    // She turns it around to show you the screen: the back swings away the short way.
    const ry = lerp(POSE.ry, POSE.ry > 180 ? 360 : 0, lift);
    st.setProperty('--mt', `translate(${px(tx)}, ${px(ty)}) scale(${sc.toFixed(4)}) perspective(1600px) rotateZ(${rz.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translate(${px(-g.w / 2)}, ${px(-g.h / 2)})`);
    // Her fingers, cut from the same photo, stay in front of the phone while she holds it.
    const [hx, hy] = on(HAND_AT[0], HAND_AT[1]);
    st.setProperty('--ht', `translate(${px(hx)}, ${px(hy)}) scale(${(cs * zoom).toFixed(4)})`);
    st.setProperty('--ho', (1 - dark).toFixed(4));
    st.setProperty('--warm', (0.3 * (1 - lift)).toFixed(4));  // the room's warm light on the screen
    st.setProperty('--lf', lift.toFixed(4));                  // its own shadow once it is out of her hands
    st.setProperty('--f', f.toFixed(4));
    record.classList.toggle('is-ready', f > 0.6);
  }

  // The phone and her fingers are drawn over the photo, so they wait for it. If the photo cannot load
  // (offline, server down), the intro stays the plain layout rather than floating hands on an empty frame.
  let photoFailed = !!photoImg && photoImg.complete && photoImg.naturalWidth === 0;
  function photoState() {
    const ok = !!photoImg && photoImg.complete && photoImg.naturalWidth > 0;
    root.classList.toggle('photo-ready', ok);
    return ok;
  }

  function chooseIntro() {
    const on = !!intro && wide.matches && !reduced.matches && !photoFailed;
    if (on === introLive) return;
    introLive = on;
    root.classList.toggle('intro-live', on);
    if (!on && intro) { intro.removeAttribute('style'); shown = null; }
    layoutIntro();
    updateIntro();
  }

  /* ── Scroll ── */
  let ticking = false;
  function syncNav() {
    // Light nav only while the dark, pinned part of the intro fills the screen.
    const over = introLive && introDark && intro.getBoundingClientRect().bottom >= window.innerHeight - 2;
    nav.classList.toggle('is-over', over);
    nav.classList.toggle('is-scrolled', !over && window.scrollY > 8);
  }
  function update() {
    ticking = false;
    updateIntro();
    syncNav();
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
  if (photoImg) {
    photoImg.addEventListener('load', () => { photoFailed = false; photoState(); chooseIntro(); layoutIntro(); });
    photoImg.addEventListener('error', () => { photoFailed = true; photoState(); chooseIntro(); update(); });
    photoState();
  }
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
