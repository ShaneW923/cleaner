// Stone map: caches as irregular stones pressed together, each with its exact
// share of the area. The map is a slanted triangle: from a thin end below the
// panel, up to a thin end at the top right. The sky between them is free space.
// Pure geometry (no DOM).
(function () {
  const lerp = (a, b, t) => a + (b - a) * t;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  function signed(p) {
    let a = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
    return a / 2;
  }
  const area = (p) => Math.abs(signed(p));
  function centroid(p) {
    let x = 0, y = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const c = p[j][0] * p[i][1] - p[i][0] * p[j][1];
      x += (p[j][0] + p[i][0]) * c; y += (p[j][1] + p[i][1]) * c;
    }
    return [x / (6 * signed(p)), y / (6 * signed(p))];
  }
  // Point at share t (0..1) of the way along a line of points
  function along(line, t) {
    const L = line.slice(1).map((p, i) => dist(line[i], p));
    let left = t * L.reduce((a, b) => a + b, 0);
    for (let i = 0; i < L.length; i++) {
      if (left <= L[i] || i === L.length - 1) return mix(line[i], line[i + 1], Math.min(1, left / L[i]));
      left -= L[i];
    }
  }

  // The space for stones, and the sky above them. panel: its right and bottom edge
  function room(W, H, panel) {
    const M = 22, T = 16, R = W - M, B = H - M, { r, b } = panel;
    return {
      panel,
      inner: [[R - 80, T], [r, b - 8], [M, b]],
      outer: [[R, T], [R, B], [M, B]],
      sky: [[r, T], [R - 110, T], [r, b - 40]],
    };
  }

  // Weighted Voronoi. Biggest stones start in the middle, smaller ones towards
  // both ends. nodes: [{ id, value }] biggest first. Selecting redraws the same
  // stones; when some change, the others start from where they were, so they
  // stay put. forget() makes the next layout start afresh.
  let last = { key: '', cells: [], space: '', seeds: new Map() };
  const forget = () => { last = { key: '', cells: [], space: '', seeds: new Map() }; };
  function layout(nodes, space) {
    if (!nodes.length) return [];
    const where = JSON.stringify(space), key = where + nodes.map((n) => [n.id, n.value]);
    if (key !== last.key) {
      const known = where === last.space ? last.seeds : new Map(), values = nodes.map((n) => n.value);
      const start = nodes.map((n) => known.get(n.id));
      // From scratch: a few tries, keep the one without slivers
      const tries = start.some(Boolean) ? [0] : [0, 0.37, 0.71];
      const best = tries.map((t) => solve(values, space, start, t)).sort((a, b) => a.worst - b.worst)[0];
      last = { key, space: where, cells: best.polys.map((p) => cell(p, space.panel)), seeds: new Map(nodes.map((n, i) => [n.id, best.S[i]])) };
    }
    return last.cells.map((c, i) => ({ ...nodes[i], ...c }));
  }
  // Long thin shapes score high
  const thin = (p) => (p.length < 3 ? 1e6 : p.reduce((s, q, i) => s + dist(q, p[(i + 1) % p.length]), 0) ** 2 / area(p));

  function solve(values, { inner, outer }, start, phase) {
    const outline = [...outer, ...inner.slice().reverse()], total = values.reduce((a, b) => a + b, 0), full = area(outline);
    const order = [];
    values.forEach((_, i) => (i % 2 ? order.push(i) : order.unshift(i)));
    const S = [];
    let acc = 0;
    order.forEach((i, k) => {
      const u = (acc + values[i] / 2) / total, v = 0.12 + 0.76 * ((k * 0.618 + phase) % 1);
      acc += values[i];
      const [x, y] = mix(along(inner, u), along(outer, u), v);
      S[i] = { x, y, w: 0, ...start[i], t: (values[i] / total) * full };
    });
    const cut = (gap) => S.map((s) => {
      let p = outline;
      for (const o of S) {
        if (o === s || p.length < 3) continue;
        const nx = 2 * (o.x - s.x), ny = 2 * (o.y - s.y), q = [];
        const c = o.x ** 2 + o.y ** 2 - s.x ** 2 - s.y ** 2 + s.w - o.w - Math.hypot(nx, ny) * gap;
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
          const a = nx * p[j][0] + ny * p[j][1] - c, b = nx * p[i][0] + ny * p[i][1] - c;
          if ((a <= 0) !== (b <= 0)) q.push(mix(p[j], p[i], a / (a - b)));
          if (b <= 0) q.push(p[i]);
        }
        p = q;
      }
      return p;
    });
    for (let k = 0; k < 300; k++) cut(0).forEach((p, i) => {
      const s = S[i], a = p.length > 2 ? area(p) : 0;
      if (a > 1 && k < 200) { const c = centroid(p); s.x = lerp(s.x, c[0], 0.5); s.y = lerp(s.y, c[1], 0.5); }
      s.w += (s.t - a) * 0.2;
    });
    const polys = cut(1.5);
    return { S, polys, worst: Math.max(...polys.map(thin)) };
  }

  // A drawable stone: its outline, its size, and the box its text goes in
  function cell(poly, panel = { r: 0, b: 0 }) {
    if (poly.length < 3 || area(poly) < 12) return { poly, shape: null, size: 0, x: 0, y: 0, w: 0, h: 0 };
    const shape = rounded(poly);
    return { poly, shape, size: Math.sqrt(area(shape)), ...textBox(shape, panel) };
  }

  // One shared wave over the whole map, so both sides of a seam curve the same way
  const bend = ([x, y]) => [
    x + Math.sin(y / 62 + 1.2) * 7 + Math.sin((x + y) / 53) * 2,
    y + Math.sin(x / 68 + 0.5) * 7 + Math.sin((x - y) / 57) * 2,
  ];
  function rounded(p) {
    const size = Math.sqrt(area(p)), r = Math.min(44, size * 0.34), out = [];
    // A very short edge would leave a sharp tip: merge its two ends first
    for (let i = 0; p.length > 4 && i < p.length;) {
      const a = p[i], b = p[(i + 1) % p.length];
      if (dist(a, b) < Math.min(20, size * 0.16)) { p = p.map((q) => (q === a ? mix(a, b, 0.5) : q)).filter((q) => q !== b); i = 0; } else i++;
    }
    const n = p.length, toward = (a, b) => mix(a, b, Math.min(r / (dist(a, b) || 1), 0.5));
    for (let i = 0; i < n; i++) {
      const cur = p[i], next = p[(i + 1) % n], a = toward(cur, p[(i + n - 1) % n]), b = toward(cur, next), e = toward(next, cur);
      for (let k = 0; k <= 8; k++) out.push(mix(mix(a, cur, k / 8), mix(cur, b, k / 8), k / 8));
      const steps = Math.ceil(dist(b, e) / 12);
      for (let k = 1; k < steps; k++) out.push(mix(b, e, k / steps));
    }
    return soften(out.map(bend));
  }
  // Wear the corners down: evenly spaced points, each averaged with its neighbours
  function soften(p) {
    const N = 120, w = 5, L = p.map((q, i) => dist(q, p[(i + 1) % p.length])), total = L.reduce((a, b) => a + b, 0);
    let q = [];
    for (let i = 0, k = 0, acc = 0; i < N; i++) {
      while (k < p.length - 1 && acc + L[k] < (i / N) * total) acc += L[k++];
      q.push(mix(p[k], p[(k + 1) % p.length], L[k] ? ((i / N) * total - acc) / L[k] : 0));
    }
    for (let n = 0; n < 2; n++) {
      q = q.map((_, i) => [0, 1].map((z) => {
        let v = 0;
        for (let k = -w; k <= w; k++) v += q[(i + k + N) % N][z];
        return v / (2 * w + 1);
      }));
    }
    return q;
  }

  // Where the text goes: wide, near the middle, and not under the panel.
  // Two lines if they fit, else one.
  function textBox(p, panel) {
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), c = centroid(p);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const span = (x, y) => {
      let l = y < panel.b ? panel.r : -Infinity, r = Infinity, n = 0;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        if ((p[i][1] > y) === (p[j][1] > y)) continue;
        const X = p[i][0] + ((y - p[i][1]) * (p[j][0] - p[i][0])) / (p[j][1] - p[i][1]);
        if (X <= x) { l = Math.max(l, X); n++; } else r = Math.min(r, X);
      }
      return n % 2 ? Math.min(x - l, r - x) : -1;
    };
    for (const [lines, h] of [[[-20, 0, 22], 46], [[-9, 9], 28]]) {
      let best = null;
      for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) {
        const x = lerp(x0, x1, i / 16), y = lerp(y0, y1, j / 16), w = 2 * Math.min(...lines.map((k) => span(x, y + k)));
        const score = Math.min(w, 180) - Math.hypot(x - c[0], y - c[1]) * 1.1;
        if (w > 40 && (!best || score > best.score)) best = { score, x: x - w / 2, y: y - h / 2, w, h };
      }
      if (best) return { x: best.x, y: best.y, w: best.w, h: best.h };
    }
    return { x: c[0], y: c[1], w: 0, h: 0 };
  }

  const stonePath = ({ shape }) => shape && 'M' + shape.map((q) => q.map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z';

  // Up to n points spread evenly inside a shape, outside the box `avoid`.
  // Always in the same order, so adding points never moves the others.
  function scatter(p, n, avoid) {
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
    const w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, out = [];
    for (let i = 1; out.length < n && i < n * 12 + 200; i++) {
      const x = x0 + ((i * 0.754877) % 1) * w, y = y0 + ((i * 0.56984) % 1) * h;
      let inside = false;
      for (let a = 0, b = p.length - 1; a < p.length; b = a++) {
        if ((p[a][1] > y) !== (p[b][1] > y) && x < p[a][0] + ((y - p[a][1]) * (p[b][0] - p[a][0])) / (p[b][1] - p[a][1])) inside = !inside;
      }
      const hidden = avoid && x > avoid.x && x < avoid.x + avoid.w && y > avoid.y && y < avoid.y + avoid.h;
      if (inside && !hidden) out.push([x, y]);
    }
    return out;
  }

  const Stones = { room, scatter, layout, forget, cell, stonePath, area };
  if (typeof module === 'object') module.exports = Stones; else window.Stones = Stones;
})();
