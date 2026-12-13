// The night sky behind the stones: twinkling stars for free space, and the stars
// that cleaned stones leave behind. Drawn on a canvas under the stone map.
(function () {
  const canvas = document.getElementById('sky'), ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const css = getComputedStyle(document.documentElement);
  const [ACCENT, STAR, COOL, HOLLOW] = ['--accent', '--star', '--star-cool', '--hollow'].map((k) => css.getPropertyValue(k).trim());
  const TAU = Math.PI * 2, FLY = 2800;
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;
  // The same "random" number every time, so nothing jumps when redrawn
  const rnd = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };

  // Stars hidden in a stone, spread evenly and clear of its name. Only the first
  // few are lit while the stone is there; the rest come out once it is cleaned.
  const made = new WeakMap();
  function dust(cell, bytes) {
    if (made.has(cell.shape)) return made.get(cell.shape);
    const xs = cell.shape.map((q) => q[0]), ys = cell.shape.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const path = new Path2D(window.Stones.stonePath(cell)), cx = cell.x + cell.w / 2, cy = cell.y + cell.h / 2;
    const n = Math.max(4, Math.min(110, bytes / 2.5e7)), lit = Math.min(11, Math.round(cell.size / 20)), out = [];
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.lineWidth = Math.min(30, cell.size * 0.3);
    for (let k = 1; out.length < n && k < n * 20; k++) {
      const x = lerp(x0, x1, (k * 0.754877 + rnd(1, x0)) % 1), y = lerp(y0, y1, (k * 0.56984 + rnd(2, x0)) % 1);
      if (Math.abs(x - cx) < Math.min(80, cell.w / 2 + 6) && Math.abs(y - cy) < 32) continue;
      if (!ctx.isPointInPath(path, x, y) || ctx.isPointInStroke(path, x, y)) continue; // inside, and off the edge
      const a = Math.atan2(y - my, x - mx) + (rnd(k, 6) - 0.5) * 4, far = cell.size * (0.08 + rnd(k, x0 + 7) * 0.76); // where it drifts to
      const on = out.length < lit;
      out.push({ x, y, lit: on, tx: mx + Math.cos(a) * far, ty: my + Math.sin(a) * far, r: on ? 2.2 + rnd(k, x0 + 8) ** 2 * 4 : 0.6 + rnd(k, x0 + 8) ** 3 * 1.1, p: rnd(k, x0 + 9) * TAU, v: 0.5 + rnd(k, 10) * 1.4 });
    }
    ctx.restore();
    made.set(cell.shape, out);
    return out;
  }

  // ---------- drawing ----------
  function dot(x, y, r, color, alpha) { ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }
  // A crisp four-pointed star, also used on the stones
  function glintPath(x, y, r) {
    let d = '';
    for (let i = 0; i < 8; i++) { const q = (i * Math.PI) / 4, l = i % 2 ? r * 0.16 : r; d += `${i ? 'L' : 'M'}${(x + Math.cos(q) * l).toFixed(2)} ${(y + Math.sin(q) * l).toFixed(2)}`; }
    return d + 'Z';
  }
  function glint(x, y, r, color, alpha) { ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.fill(new Path2D(glintPath(x, y, r))); }

  let W = 0, H = 0, scene = { stars: [], gone: [] }, shot = null, nextShot = 6, drawn = 0;
  function draw(ms) {
    const t = still ? 0 : ms / 1000;
    drawn = ms;
    ctx.clearRect(0, 0, W, H);
    scene.stars.forEach(([x, y, gain], i) => {
      const a = 0.62 + 0.38 * Math.sin(t * (0.5 + rnd(i, 3) * 1.6) + rnd(i, 2) * TAU);
      if (gain) dot(x, y, 2.2, ACCENT, 0.6 + 0.4 * a);
      else if (i % 29 === 9) glint(x, y, 4 + 4 * a, ACCENT, a);
      else dot(x, y, 0.6 + rnd(i, 1) ** 4 * 1.7, STAR, a * 0.85);
    });
    // A shooting star now and then
    if (!still && scene.stars.length && t > nextShot) { shot = { t, x: W * (0.45 + Math.random() * 0.35), y: H * (0.04 + Math.random() * 0.12) }; nextShot = t + 8 + Math.random() * 10; }
    if (shot && t - shot.t < 0.9) {
      const k = (t - shot.t) / 0.9, x = shot.x - k * 210, y = shot.y + k * 95, g = ctx.createLinearGradient(x, y, x + 90, y - 41);
      g.addColorStop(0, '#fff'); g.addColorStop(1, '#fff0');
      ctx.globalAlpha = Math.sin(k * Math.PI); ctx.strokeStyle = g; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 90, y - 41); ctx.stroke();
    }
    // A cleaned stone fades; its stars drift apart, and more come out
    for (const { cell, at, trashed, motes, path } of scene.gone) {
      const k = still ? 1 : ease((ms - at) / FLY), fade = still ? 0 : 1 - ease((ms - at) / 900), color = trashed ? COOL : ACCENT;
      if (fade > 0.01) { ctx.globalAlpha = fade; ctx.fillStyle = HOLLOW; ctx.fill(path); ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.4; ctx.stroke(path); }
      motes.forEach((m, i) => {
        const tw = 0.6 + 0.4 * Math.sin(t * m.v + m.p), x = lerp(m.x, m.tx, k), y = lerp(m.y, m.ty, k);
        if (x < scene.panel.r && y < scene.panel.b) return;
        if (m.lit) glint(x, y, m.r * lerp(1, 0.7 + 0.4 * tw, k), i % 2 ? STAR : color, lerp(1, tw, k));
        else dot(x, y, m.r, i % 4 ? STAR : color, k * tw * 0.9);
      });
    }
  }

  // stars: [x, y, gain]; gone: cleaned stones [{ cell, bytes, at, trashed }]
  function show(next, w, h) {
    const k = devicePixelRatio || 1;
    W = w; H = h;
    canvas.width = w * k; canvas.height = h * k;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    scene = { ...next, gone: next.gone.map((g) => ({ ...g, motes: dust(g.cell, g.bytes), path: new Path2D(window.Stones.stonePath(g.cell)) })) };
    draw(performance.now());
  }

  // Twinkling needs few frames; only flying stars and shooting stars run at full speed
  function tick(ms) {
    const busy = (shot && ms / 1000 - shot.t < 1) || scene.gone.some((g) => ms - g.at < FLY);
    if ((scene.stars.length || scene.gone.length) && ms - drawn > (busy ? 0 : 45)) draw(ms);
    requestAnimationFrame(tick);
  }
  if (!still) requestAnimationFrame(tick);

  window.Sky = { show, dust, glintPath };
})();
