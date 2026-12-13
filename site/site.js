// The landing page: scale the ready-to-use demo and scatter stars behind it.
(function () {
  const top = document.querySelector('.top');
  const toggle = document.getElementById('downloadToggle');
  const menu = document.getElementById('downloadMenu');
  const download = toggle.closest('.nav-download');
  function setMenu(open, restoreFocus = false) {
    toggle.setAttribute('aria-expanded', String(open));
    menu.hidden = !open;
    if (restoreFocus) toggle.focus();
  }
  toggle.addEventListener('click', () => setMenu(menu.hidden));
  document.addEventListener('pointerdown', (e) => {
    if (!download.contains(e.target)) setMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); setMenu(false, true); }
  });
  menu.addEventListener('click', (e) => {
    if (e.target.closest('a')) setMenu(false, true);
  });
  download.addEventListener('focusout', (e) => {
    if (!download.contains(e.relatedTarget)) setMenu(false);
  });
  // Pointer events inside the demo iframe belong to its own document.
  window.addEventListener('blur', () => {
    requestAnimationFrame(() => {
      if (document.activeElement === frame) setMenu(false);
    });
  });
  function updateTop() { top.classList.toggle('scrolled', scrollY > 8); }
  addEventListener('scroll', updateTop, { passive: true });
  updateTop();

  const demo = document.querySelector('.demo');
  const frame = document.getElementById('app');
  const W = 1180, H = 760;
  // Below this the interface is too small to click: it becomes a picture
  const LOOK_ONLY = 0.55;

  function fit() {
    const room = demo.clientWidth - parseFloat(getComputedStyle(demo).paddingLeft) * 2;
    const s = Math.min(1, room / W);
    demo.style.setProperty('--s', s);
    demo.style.setProperty('--w', `${W * s}px`);
    demo.style.setProperty('--h', `${H * s}px`);
    const look = s < LOOK_ONLY;
    demo.classList.toggle('look-only', look);
    frame.tabIndex = look ? -1 : 0;
  }
  addEventListener('resize', fit);
  fit();

  // Keep final illustration states as the default when JS or motion is unavailable.
  const shots = [...document.querySelectorAll('.point-shot')];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let pointObserver;
  const playPoint = (shot) => {
    if (motion.matches) return;
    shot.classList.remove('play');
    void shot.offsetWidth;
    shot.classList.add('play');
  };
  function setupPointMotion() {
    pointObserver?.disconnect();
    shots.forEach((shot) => shot.classList.remove('pre', 'play'));
    if (motion.matches || !('IntersectionObserver' in window)) return;
    pointObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.intersectionRatio >= 0.6) {
          playPoint(entry.target);
          pointObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.6 });
    shots.forEach((shot) => { shot.classList.add('pre'); pointObserver.observe(shot); });
  }
  shots.forEach((shot) => shot.addEventListener('mouseenter', () => playPoint(shot)));
  motion.addEventListener('change', setupPointMotion);
  setupPointMotion();

  const contact = document.querySelector('.contact');
  const contactButton = document.getElementById('contactToggle');
  const contactStatus = document.getElementById('contactStatus');
  const email = 'nagimorikawa8@gmail.com';
  let feedbackTimer;
  async function copyEmail() {
    let copied = false;
    try {
      await navigator.clipboard.writeText(email);
      copied = true;
    } catch {
      // A same-page fallback for browsers without secure Clipboard API access.
      const field = document.createElement('textarea');
      field.value = email;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.append(field);
      field.select();
      try { copied = document.execCommand('copy'); } catch {}
      field.remove();
      contactButton.focus({ preventScroll: true });
    }
    clearTimeout(feedbackTimer);
    contactStatus.textContent = copied ? '已复制' : '复制失败，请手动复制';
    contact.classList.add('show-feedback');
    feedbackTimer = setTimeout(() => {
      contact.classList.remove('show-feedback');
      contactStatus.textContent = '';
    }, 2400);
  }
  contactButton.addEventListener('click', copyEmail);

  // Stars: the same ones every visit (fixed seed), a few in moonlight yellow
  const sky = document.getElementById('sky');
  const NS = 'http://www.w3.org/2000/svg';
  function stars() {
    const w = innerWidth, h = innerHeight;
    sky.setAttribute('viewBox', `0 0 ${w} ${h}`);
    sky.replaceChildren();
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const n = Math.round((w * h) / 9000);
    for (let i = 0; i < n; i++) {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('class', 's' + (i % 4 === 0 ? ' t' : ''));
      c.setAttribute('cx', rnd() * w);
      c.setAttribute('cy', rnd() * h);
      c.setAttribute('r', 0.4 + rnd() * 0.8);
      c.style.animationDelay = `${-rnd() * 4}s`;
      sky.append(c);
    }
    for (let i = 0; i < Math.max(4, n / 18); i++) {
      const x = rnd() * w, y = rnd() * h, r = 2.5 + rnd() * 3;
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('class', 's y t');
      p.setAttribute('d', `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`);
      p.style.animationDelay = `${-rnd() * 4}s`;
      sky.append(p);
    }
  }
  let last = '';
  function maybeStars() {
    const key = `${innerWidth}x${innerHeight}`;
    if (key !== last) { last = key; stars(); }
  }
  addEventListener('resize', maybeStars);
  maybeStars();
})();
