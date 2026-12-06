const $ = (id) => document.getElementById(id);

// Opened as a plain web page (not inside the Electron app) → no file access.
if (!window.cleaner) {
  document.body.innerHTML =
    '<p style="padding:40px;text-align:center">这是界面预览，不能扫描。请在项目里运行 <code>npm start</code> 打开 App。</p>';
  throw new Error('window.cleaner missing: not running inside Electron');
}

const SVGNS = 'http://www.w3.org/2000/svg';
const MAX_STONES = 28;
// 推荐清理 and 可以清理 offer select-all and always stay open, so every ticked
// row stays visible. 不建议 is folded by default (its box still
// shows if anything inside is ticked). desc shows on hover.
const LEVELS = [
  { key: 'recommend', title: '推荐清理', selectAll: true,
    desc: '安装包、下载缓存、编译缓存、崩溃报告、日志，删了没有任何影响。会直接永久删除，空间马上释放' },
  { key: 'ok', title: '可以清理', selectAll: true, limit: 8,
    desc: '不会丢数据，但有一点代价，看每一项的标签。会移到废纸篓，可以放回' },
  { key: 'keep', title: '不建议', selectAll: false, limit: 8, foldable: true,
    desc: 'macOS 系统缓存，系统会自己管理，清理收益很小。勾选的话会移到废纸篓' },
];

// Chips shown under each name; desc appears on hover.
// The first tag says what the folder IS; warnings and status follow.
// (Whether to delete is the group; the full reason shows on the item's stone.)
const TAGS = {
  installer: { label: '安装包', tone: 'type', desc: 'App 自动更新时下载的安装包，装好后就没用了' },
  download: { label: '下载缓存', tone: 'type', desc: '开发工具下载的安装包和依赖，下次用到会自动重新下载' },
  build: { label: '编译缓存', tone: 'type', desc: '编译时生成的中间文件，下次编译会重新生成' },
  oldversion: { label: '旧版本', tone: 'type', desc: 'Homebrew 升级后留下的旧版本，正在用的版本不受影响' },
  crash: { label: '崩溃报告', tone: 'type', desc: 'App 崩溃时留下的报告，删了没影响' },
  log: { label: '日志', tone: 'type', desc: '运行日志，删了没影响' },
  web: { label: '网页缓存', tone: 'type', desc: '网页、图片和脚本的缓存，删了第一次打开会慢一点' },
  image: { label: '图片缓存', tone: 'type', desc: '缩略图、封面这类图片，删了会重新下载' },
  network: { label: '网络缓存', tone: 'type', desc: 'App 联网时存下的数据，删了会重新获取' },
  chat: { label: '聊天缓存', tone: 'type', desc: '聊天 App 的缓存，删了下次打开会慢一点' },
  appcache: { label: 'App 缓存', tone: 'type', desc: 'App 自己的缓存，下次打开时重建' },
  toolcache: { label: '工具缓存', tone: 'type', desc: '命令行工具的缓存，需要时会重建' },
  model: { label: 'AI 模型', tone: 'type', desc: '下载的 AI 模型，删了要重新下载，可能很大很慢' },
  runtime: { label: '运行环境', tone: 'type', desc: '工具正在使用的运行环境，删了下次启动会重新下载' },
  system: { label: '系统缓存', tone: 'type', desc: 'macOS 系统组件的缓存，系统会自己管理' },
  // warnings
  orphan: { label: '未找到 App', tone: 'warn', desc: '没找到对应的 App，可能是已卸载 App 的残留' },
  media: { label: '含聊天图片', tone: 'warn', desc: '里面有较多图片或视频，可能是聊天原图，过期的原图删了可能找不回' },
  maybechat: { label: '可能含聊天文件', tone: 'warn', desc: '没法检查内容，里面可能有收到的图片和文件' },
  // status
  running: { label: '运行中', tone: 'status', desc: 'App 正在运行，清理时会跳过。先退出它，再重新扫描' },
  partial: { label: '部分无权限', tone: 'status', desc: '有些文件夹没有权限读取，实际大小可能更大' },
};

const STATUS_TAGS = new Set(['running', 'partial']);

const state = {
  items: new Map(),   // row key → row (row.cleaned = 'deleted' | 'trashed' once done)
  selected: new Set(),
  showAll: {},
  keepOpen: false,    // 不建议 card folded by default
  scanning: false,
  scanned: false,
  progress: { done: 0, total: 0, current: '' },
  disk: null,
  cleaning: false,
  seenStones: new Set(),
  hot: null,
  cleanSince: 0,      // when the last stone was cleaned (0 = some are left)
  protected: new Set(), // row keys the user protected (saved on disk)
  protectError: null,   // protect list unreadable → cleaning is disabled
  lastResult: null,     // summary line after cleaning
};

// ---------- formatting ----------
// precise: always keep one decimal, so free space visibly changes as you select
function split(bytes, precise = false) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) { bytes /= 1000; i++; }
  const num = i === 0 ? String(Math.round(bytes)) : bytes >= 100 && !precise ? bytes.toFixed(0) : bytes.toFixed(1);
  return [num, units[i]];
}
const fmt = (b) => split(b).join(' ');
const fmtPrecise = (b) => split(b, true).join(' ');
const label = (it) => it.displayName || it.appName || it.folder;
const live = () => [...state.items.values()].filter((i) => !i.cleaned && !state.protected.has(i.id));
const protectedItems = () => [...state.items.values()].filter((i) => !i.cleaned && state.protected.has(i.id));
const selectedItems = () => live().filter((i) => state.selected.has(i.id));
// Recommended rows are deleted permanently (space freed now); the rest go to the Trash
const willDelete = (i) => i.level === 'recommend';
const sum = (arr) => arr.reduce((s, i) => s + i.bytes, 0);

// ---------- render: hero ----------
function renderHero() {
  const all = live();
  const rec = all.filter((i) => i.level === 'recommend');
  const sel = selectedItems();
  // Running apps' rows will be skipped, so they don't count toward the totals
  const doable = sel.filter((i) => !i.appRunning);
  const freeing = sum(doable.filter(willDelete));        // freed right away
  const toTrash = sum(doable.filter((i) => !willDelete(i))); // freed when the Trash is emptied
  const free = state.disk ? state.disk.free : null;
  let caption = '', summary = '';

  // Big number is always "available space". With something selected that
  // will be deleted: small "now →" then the big "after cleaning" figure.
  const big = free === null ? null : free + freeing;
  $('bigFrom').textContent = freeing ? `${fmtPrecise(free)} →` : '';
  if (free !== null) {
    caption = freeing ? '清理后可用' : '可用空间';
    if (toTrash) caption += ` · 另有 ${fmt(toTrash)} 移到废纸篓`;
  }

  if (state.scanning) {
    const { done, total, current } = state.progress;
    caption = total ? `正在扫描 ${done}/${total} · ${current}` : '正在准备…';
  } else if (!state.scanned) {
    if (free === null) caption = '扫描缓存，看看哪些能放心清理';
  } else if (state.lastResult) {
    summary = state.lastResult;
  } else {
    summary = rec.length
      ? `可以清理 ${fmt(sum(all.filter((i) => i.level !== 'keep')))}，其中 ${fmt(sum(rec))} 可以放心删除。`
      : '没有推荐清理的内容。';
  }
  if (state.protectError) summary = `${state.protectError}。为了安全，暂时不能清理。`;

  document.querySelector('.big').hidden = big === null;
  if (big !== null) { const [n, u] = split(big, true); $('bigNum').textContent = n; $('bigUnit').textContent = u; }
  $('bigCaption').textContent = caption;
  $('summary').textContent = summary;
  $('progressLine').hidden = !state.scanning;
  const { done, total } = state.progress;
  $('progressBar').style.width = total ? `${(done / total) * 100}%` : '0';
  renderDisk(sum(all), sum(sel));
}

// One bar + one short line; each segment's figure shows on hover.
function renderDisk(cacheBytes, selBytes) {
  const d = state.disk;
  $('disk').hidden = !d;
  if (!d) return;
  const used = d.total - d.free;
  const parts = {
    Used: [Math.max(0, used - cacheBytes), cacheBytes ? '其他占用' : '已用'],
    Cache: [cacheBytes - selBytes, '缓存'],
    Sel: [selBytes, '已选'],
    Free: [d.free, '可用'],
  };
  for (const [k, [v, name]] of Object.entries(parts)) {
    const seg = $('seg' + k);
    // Keep tiny-but-nonzero segments visible as a sliver
    seg.style.width = v > 0 ? `max(3px, ${(v / d.total) * 100}%)` : '0';
    seg.dataset.w = v > 0 ? '1' : '0';
    seg.onmousemove = (e) => showTip(e, name, k === 'Free' ? fmtPrecise(v) : fmt(v), `占磁盘的 ${((v / d.total) * 100).toFixed(1)}%`);
    seg.onmouseleave = hideTip;
  }
  $('diskTotal').textContent = `共 ${fmt(d.total)} · 已用 ${Math.round((used / d.total) * 100)}%`;
}

// ---------- render: grouped list ----------
function renderGroups() {
  const box = $('groups');
  box.replaceChildren();
  for (const lvl of LEVELS) {
    const list = live().filter((i) => i.level === lvl.key).sort((a, b) => b.bytes - a.bytes);
    if (!list.length) continue;
    const nSel = list.filter((i) => state.selected.has(i.id)).length;

    const g = el('div', `group ${lvl.key}`);
    const head = el('div', 'group-head');
    // The box ticks or clears the whole group. 不建议 only shows its state: pick those one by one
    const tick = groupCheck(nSel === list.length, nSel > 0 && nSel < list.length, !lvl.selectAll);
    tick.ariaLabel = `全选${lvl.title}`;
    tick.onclick = (e) => e.stopPropagation();
    tick.onchange = () => {
      list.forEach((i) => (nSel === list.length ? state.selected.delete(i.id) : state.selected.add(i.id)));
      renderAll();
    };
    const info = el('span', 'info', 'ⓘ');
    info.onmousemove = (e) => showTip(e, lvl.title, `${list.length} 项`, lvl.desc);
    info.onmouseleave = hideTip;
    head.append(tick, el('span', 'title', lvl.title), info, el('span', 'meta', fmt(sum(list))));
    const open = !lvl.foldable || state.keepOpen;
    if (lvl.foldable) {
      head.classList.add('foldable');
      head.append(el('span', 'fold', open ? '收起' : '展开'));
      head.onclick = () => { state.keepOpen = !state.keepOpen; renderGroups(); };
    }
    g.append(head);
    if (!open) { box.append(g); continue; }

    // Long groups show their biggest few; "显示其余" only ever expands
    const limit = lvl.limit && !state.showAll[lvl.key] ? lvl.limit : Infinity;
    const ul = el('ul', 'rows');
    for (const it of list.slice(0, limit)) ul.append(row(it));
    g.append(ul);
    if (list.length > limit) {
      const more = el('button', 'more', `显示其余 ${list.length - limit} 项 · ${fmt(sum(list.slice(limit)))}`);
      more.onclick = () => { state.showAll[lvl.key] = true; renderGroups(); };
      g.append(more);
    }
    box.append(g);
  }

  // Protected rows: never cleaned, left out of the map and totals
  const prot = protectedItems().sort((a, b) => b.bytes - a.bytes);
  if (prot.length) {
    const g = el('div', 'group protected');
    const head = el('div', 'group-head');
    const info = el('span', 'info', 'ⓘ');
    info.onmousemove = (e) => showTip(e, '已保护', `${prot.length} 项`, '保护的项目永远不会被清理，也不会出现在石头图和统计里');
    info.onmouseleave = hideTip;
    head.append(groupCheck(false, false, true), el('span', 'title', '已保护'), info, el('span', 'meta', fmt(sum(prot))));
    g.append(head);
    const ul = el('ul', 'rows');
    for (const it of prot) ul.append(row(it, { isProtected: true }));
    g.append(ul);
    box.append(g);
  }
}

function groupCheck(checked, some, disabled) {
  return Object.assign(el('input', 'check'), { type: 'checkbox', checked, indeterminate: some, disabled });
}

async function setProtected(id, on) {
  on ? state.protected.add(id) : state.protected.delete(id);
  if (on) state.selected.delete(id);
  hideTip();
  renderAll();
  try {
    await window.cleaner.saveProtected([...state.protected]);
  } catch (e) {
    state.protectError = '保护名单保存失败';
    renderAll();
  }
}

function row(it, { isProtected = false } = {}) {
  const li = el('li', isProtected ? 'row is-protected' : 'row');
  li.dataset.id = it.id;
  if (state.hot === it.id) li.classList.add('hot');

  const cb = el('input', 'check');
  cb.type = 'checkbox';
  cb.checked = state.selected.has(it.id);
  cb.disabled = isProtected;
  cb.onchange = () => toggle(it.id);

  const icon = it.icon ? Object.assign(el('img'), { src: it.icon }) : el('span');

  const name = el('div', 'name');
  const tags = el('div', 'tags');
  for (const key of it.tags || []) {
    const def = TAGS[key];
    if (!def) continue;
    const tag = withTip(el('span', `tag ${def.tone || ''}`, def.label), def.label, def.desc);
    tags.append(tag);
  }
  name.append(el('div', 't', label(it)), tags);

  // Size, swapped for a protect / unprotect button on hover
  const end = el('div', 'end');
  const act = el('button', 'row-act', isProtected ? '取消保护' : '保护');
  withTip(act, act.textContent, isProtected ? '放回原来的分组，可以再次清理' : '永远不清理这一项，它会移到列表最下面的“已保护”');
  act.onclick = (e) => { e.stopPropagation(); setProtected(it.id, !isProtected); };
  end.append(el('span', 'size', fmt(it.bytes)), act);

  li.append(cb, icon, name, end);
  li.onmouseenter = () => setHot(it.id);
  li.onmouseleave = () => setHot(null);
  li.ondblclick = () => window.cleaner.reveal(it.paths[0]);
  return li;
}

// ---------- render: stone garden ----------
function renderGarden() {
  const svg = $('map');
  const { width, height } = svg.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.replaceChildren();
  // The map appears once, when the scan is done; until then only the progress shows
  $('emptyGarden').hidden = !state.scanning && state.scanned;
  if (state.scanning || !state.items.size || width < 10) { window.Sky.show({ stars: [], gone: [] }, width, height); return; }

  // Biggest folders get their own stone; the rest gather into one "其他" stone per level.
  const all = [...state.items.values()].filter((i) => !state.protected.has(i.id)).sort((a, b) => b.bytes - a.bytes);
  const nodes = all.slice(0, MAX_STONES).map((it) => ({ id: it.id, value: it.bytes, it }));
  for (const lvl of LEVELS) {
    const rest = all.slice(MAX_STONES).filter((i) => i.level === lvl.key && !i.cleaned);
    if (rest.length) nodes.push({ id: 'other-' + lvl.key, value: sum(rest), other: { level: lvl.key, count: rest.length, bytes: sum(rest) } });
  }
  nodes.sort((a, b) => b.value - a.value);

  // Free space is the sky above the stones. It isn't drawn to scale —
  // at 10x+ the cache total it would shrink every stone to a dot.
  const panel = document.querySelector('.panel');
  const space = window.Stones.room(width, height, { r: panel.offsetLeft + panel.offsetWidth + 28, b: panel.offsetTop + panel.offsetHeight + 36 });
  const allClean = !live().length, stars = [], gone = [];
  state.cleanSince = allClean ? state.cleanSince || performance.now() : 0;
  if (state.disk) svg.append(freeArea(space.sky, stars, allClean && { width, height }));

  const cells = window.Stones.layout(nodes, space);
  const bright = cells.filter((c) => (c.it || c.other).level === 'recommend');
  let fresh = 0;
  for (const cell of cells) {
    const seed = cell.it ? cell.it.id : 'other-' + cell.other.level;
    const d = window.Stones.stonePath(cell);
    if (!d) continue;
    if (cell.it && cell.it.cleaned) {
      // Stones cleaned together go one after another
      if (!cell.it.goneAt) cell.it.goneAt = performance.now() + 90 * fresh++;
      gone.push({ cell, bytes: cell.it.bytes, at: cell.it.goneAt, trashed: cell.it.cleaned === 'trashed' });
      if (!allClean) svg.append(goneLabel(cell));
    }
    else svg.append(stone(cell, d, seed, bright.indexOf(cell) / Math.max(1, bright.length - 1)));
  }
  window.Sky.show({ stars, gone, panel: space.panel }, width, height);
}

// tone: 0..1, from pale moonlight (biggest) to gold, for 推荐清理 stones
function stone(cell, d, seed, tone) {
  const it = cell.it;
  const level = it ? it.level : cell.other.level;
  const g = svgEl('g', { class: `stone ${level}` });
  if (!it) g.classList.add('other');
  if (it && state.selected.has(it.id)) g.classList.add('selected');
  if (it && state.hot === it.id) g.classList.add('hot');
  if (!state.seenStones.has(seed)) { g.classList.add('new'); state.seenStones.add(seed); }
  g.dataset.id = it ? it.id : '';

  g.style.setProperty('--tone', `${tone * 100}%`);
  g.append(svgEl('path', { d, class: 'body' }));

  const name = it ? label(it) : `其他 ${cell.other.count} 项`;
  const bytes = it ? it.bytes : cell.other.bytes;
  g.append(...stoneStars(cell, bytes));
  const cx = cell.x + cell.w / 2, cy = cell.y + cell.h / 2;
  if (cell.w > 70 && cell.h > 44) {
    const size = fitSize(name, cell.w * 0.9 - 8);
    g.append(svgEl('text', { x: cx, y: cy - 2, 'font-size': size }, clip(name, cell.w - 10, size)));
    g.append(svgEl('text', { x: cx, y: cy + Math.max(14, size * 0.95), class: 'size', 'font-size': Math.max(11, size * 0.72) }, fmt(bytes)));
  } else if (cell.w > 64 && cell.h > 26) {
    g.append(svgEl('text', { x: cx, y: cy + 4, class: 'size', 'font-size': 11 }, fmt(bytes)));
  }

  g.onmousemove = (e) => showTip(e, name, fmt(bytes), it ? it.reason : '较小的缓存合在一起，可以在左边列表里逐项选择', it && it.paths);
  g.onmouseleave = () => { hideTip(); if (it) setHot(null); };
  if (it) {
    g.onmouseenter = () => setHot(it.id);
    g.onclick = () => toggle(it.id);
  }
  return g;
}

// One star stands for this much space: 1 GB, or more on a disk with lots free
function starUnit() {
  const free = state.disk ? state.disk.free / 1e9 : 0;
  return [1, 2, 5, 10, 20, 50].find((gb) => free / gb <= 420) * 1e9 || 100e9;
}

// A few clear stars on a stone, in three groups that twinkle at their own pace
function stoneStars(cell, bytes) {
  const stars = window.Sky.dust(cell, bytes).filter((m) => m.lit);
  return [0, 1, 2].map((k) => {
    const path = svgEl('path', { class: 'stars', d: stars.filter((_, i) => i % 3 === k).map((m) => window.Sky.glintPath(m.x, m.y, m.r)).join('') });
    path.style.animationDelay = `${-performance.now() - k * 2300}ms`; // redrawing must not restart the twinkle
    return path;
  });
}

// What a cleaned stone gave back, written where it was. Its dust is drawn by sky.js.
function goneLabel(cell) {
  const g = svgEl('g', { class: 'gone' });
  g.style.animationDelay = `${cell.it.goneAt - performance.now()}ms`; // fades in once, not on every redraw
  if (cell.w > 70 && cell.h > 24) {
    const verb = cell.it.cleaned === 'trashed' ? '已移到废纸篓' : '已释放';
    g.append(svgEl('text', { x: cell.x + cell.w / 2, y: cell.y + cell.h / 2 + 4 }, `${verb} ${fmt(cell.it.bytes)}`));
  }
  return g;
}

// Free disk space: a sky of stars with the figure in it. What the selection
// would free shows as extra yellow stars. Once everything is clean (`whole` is
// the map's size) the sky is all there is, and the figure takes the middle.
function freeArea(sky, stars, whole) {
  const free = state.disk.free, unit = starUnit();
  const selBytes = sum(selectedItems().filter((i) => willDelete(i) && !i.appRunning));
  const g = svgEl('g', { class: `free-area${whole ? ' all-clean' : ''}` });
  if (whole) g.style.animationDelay = `${state.cleanSince + 800 - performance.now()}ms`;
  // The figure sits where the triangle is wide
  const cx = whole ? whole.width * 0.58 : sky[0][0] + (sky[1][0] - sky[0][0]) * 0.36;
  const cy = whole ? whole.height * 0.44 : sky[0][1] + (sky[2][1] - sky[0][1]) * 0.25;
  const now = Math.round(free / unit), more = selBytes ? Math.max(1, Math.round(selBytes / unit)) : 0;
  g.append(svgEl('path', { d: whole ? `M0 0H${whole.width}V${whole.height}H0Z` : `M${sky.map((p) => p.join(' ')).join('L')}Z` }));
  stars.push(...window.Stones.scatter(sky, now + more, { x: cx - 85, y: cy - 42, w: 170, h: 92 }).map(([x, y], i) => [x, y, i >= now]));
  g.append(svgEl('text', { x: cx, y: cy - (whole ? 44 : 14), class: 'free-label' }, whole ? '都清理干净了' : '可用'));
  g.append(svgEl('text', { x: cx, y: cy + 16, class: 'free-num' }, fmtPrecise(free)));
  if (selBytes) g.append(svgEl('text', { x: cx, y: cy + 38, class: 'free-after' }, `清理后 +${fmt(selBytes)}`));
  const ratio = Math.round(free / Math.max(1, sum(live())));
  g.onmousemove = (e) => showTip(e, '磁盘可用空间', fmt(free),
    `磁盘共 ${fmt(state.disk.total)}。一颗星约 ${unit / 1e9} GB。这一块不按比例画，实际约是缓存总量的 ${ratio} 倍`);
  g.onmouseleave = hideTip;
  return g;
}

// Stone names: 11 to 20px depending on the room, cut short only if 11px is too wide
const pen = document.createElement('canvas').getContext('2d');
function textWidth(text, size) {
  pen.font = `300 ${size}px ui-serif, "New York", "Songti SC", serif`;
  return pen.measureText(text).width;
}
const fitSize = (text, room) => Math.max(11, Math.min(20, room / 6, (12 * room) / textWidth(text, 12)));
function clip(text, room, size) {
  if (textWidth(text, size) <= room + 1) return text;
  while (text.length > 2 && textWidth(text + '…', size) > room) text = text.slice(0, -1);
  return text + '…';
}

// ---------- interaction ----------
function toggle(id) {
  state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
  renderAll();
}

function setHot(id) {
  state.hot = id;
  document.querySelectorAll('.row.hot, .stone.hot').forEach((n) => n.classList.remove('hot'));
  if (!id) return;
  document.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach((n) => n.classList.add('hot'));
}

function withTip(node, title, text) {
  node.onmousemove = (e) => showTip(e, title, '', text);
  node.onmouseleave = hideTip;
  return node;
}

// One floating tooltip for the whole window.
function showTip(e, title, size, reason, paths) {
  const tip = $('tooltip');
  tip.replaceChildren(el('div', 'tt', size ? `${title} · ${size}` : title), el('div', 'tr', reason));
  if (paths && paths.length) {
    const short = paths.map((p) => p.replace(/^\/Users\/[^/]+/, '~'));
    tip.append(el('div', 'tp', (paths.length > 1 ? `${paths.length} 个文件夹：\n` : '') + short.join('\n')));
  }
  tip.hidden = false;
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  const y = e.clientY + 18 + tip.offsetHeight > window.innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 18;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
function hideTip() { $('tooltip').hidden = true; }

function renderFooter() {
  const sel = selectedItems();
  $('selectedInfo').textContent = sel.length ? `已选 ${sel.length} 项 · ${fmt(sum(sel))}` : '未选择';
  $('cleanBtn').disabled = state.scanning || state.cleaning || !sel.length || Boolean(state.protectError);
}

function renderAll() {
  renderHero();
  renderGroups();
  renderGarden();
  renderFooter();
}

// ---------- scanning ----------
function renderScan() {
  const { done, total, current } = state.progress;
  const share = state.scanning && total ? done / total : 0;
  $('scanRing').style.strokeDasharray = `${share} 1`;
  $('scanRing').style.visibility = share ? 'visible' : 'hidden';
  $('bigScanBtn').disabled = state.scanning;
  $('bigScanBtn').textContent = state.scanning ? `${Math.round(share * 100)}%` : '开始扫描';
  $('scanNote').textContent = !state.scanning ? '扫描缓存、日志和开发工具缓存，扫描不会删除任何东西' : current ? `正在扫描 ${current}` : '正在准备…';
}

// Folders of the same app with the same type become one row, e.g. Chrome's
// "Google" and "com.google.Chrome" web caches. Different types stay apart
// (ChatGPT's installer is recommended, its web cache isn't).
window.cleaner.onItem((it) => {
  if (it.bytes === 0) return;
  const key = it.groupKey;
  const prev = state.items.get(key);
  if (prev) {
    // The largest folder speaks for the row (its warnings and explanation);
    // only status tags are combined across folders.
    const status = new Set([...prev.tags, ...it.tags].filter((t) => STATUS_TAGS.has(t)));
    if (it.bytes > Math.max(...Object.values(prev.pathBytes))) {
      Object.assign(prev, { reason: it.reason, tags: it.tags.slice(), icon: it.icon || prev.icon });
    }
    prev.tags = [...prev.tags.filter((t) => !STATUS_TAGS.has(t)), ...status];
    prev.bytes += it.bytes;
    prev.paths.push(it.path);
    prev.pathBytes[it.path] = it.bytes;
    prev.partial = prev.partial || it.partial;
  } else {
    state.items.set(key, { ...it, id: key, paths: [it.path], pathBytes: { [it.path]: it.bytes } });
  }
});
window.cleaner.onProgress((p) => {
  if (!state.scanning) return;
  state.progress = p;
  renderHero();
  renderScan();
});

async function startScan() {
  Object.assign(state, { scanning: true, lastResult: null, progress: { done: 0, total: 0, current: '' } });
  state.items.clear();
  state.selected.clear();
  state.seenStones.clear();
  $('scanBtn').hidden = true;
  $('cancelBtn').hidden = false;
  renderAll();
  renderScan();

  const [res, disk] = await Promise.all([window.cleaner.startScan(), window.cleaner.diskSpace()]);
  window.Stones.forget(); // everything is found: settle the map once
  Object.assign(state, { scanning: false, scanned: true, disk });
  $('scanBtn').hidden = false;
  $('scanBtn').textContent = '重新扫描';
  $('cancelBtn').hidden = true;
  renderScan();
  renderAll();
  if (!res.ok) $('summary').textContent = `扫描出错：${res.error}`;
  else if (res.cancelled) $('summary').textContent = '扫描已停止，下面是已经找到的部分。';
}

$('scanBtn').onclick = startScan;
$('bigScanBtn').onclick = startScan;
$('cancelBtn').onclick = () => window.cleaner.cancelScan();

// ---------- clean ----------
// One plain item (no app to quit first) is cleaned straight away; anything
// more gets a confirm dialog that names every item, biggest first.
$('cleanBtn').onclick = () => {
  const sel = selectedItems();
  if (sel.length === 1 && !sel[0].appRunning) { runClean(); return; }

  const del = sel.filter(willDelete), tr = sel.filter((i) => !willDelete(i));
  const running = sel.filter((i) => i.appRunning).map(label);
  $('confirmTitle').textContent = `清理 ${sel.length} 项？`;
  const sections = [];
  if (del.length) sections.push(['永久删除', del, '空间马上释放']);
  if (tr.length) sections.push(['移到废纸篓', tr, '可以从废纸篓放回']);
  $('confirmList').replaceChildren(...sections.map(([verb, list, hint]) => {
    const sec = el('li', 'confirm-sec');
    const head = el('div', 'confirm-head');
    const doable = list.filter((i) => !i.appRunning);
    head.append(el('b', '', verb), el('span', '', `${doable.length} 项 · ${fmt(sum(doable))}`), el('span', 'muted', hint));
    const items = el('ul', 'confirm-items');
    for (const it of [...list].sort((a, b) => b.bytes - a.bytes)) {
      const li = el('li', it.appRunning ? 'is-running' : '');
      li.append(el('span', 'n', label(it) + (it.appRunning ? '（运行中，会跳过）' : '')), el('span', 's', fmt(it.bytes)));
      items.append(li);
    }
    sec.append(head, items);
    return sec;
  }));
  $('confirmNote').textContent = running.length
    ? `${running.join('、')} 正在运行，会被跳过。想清理的话，先退出它们再重新扫描。` : '';
  $('confirmNote').hidden = !running.length;
  $('confirm').showModal();
};
$('confirmNo').onclick = () => $('confirm').close();
$('confirmYes').onclick = () => { $('confirm').close(); runClean(); };

async function runClean() {
  const targets = selectedItems();
  state.cleaning = true;
  renderFooter();
  $('summary').textContent = '正在清理…';
  let res;
  try {
    res = await window.cleaner.clean(targets.map((i) => i.id));
  } catch (e) {
    state.cleaning = false;
    state.lastResult = `清理出错：${e.message}`;
    renderAll();
    return;
  }

  let deleted = 0, trashed = 0;
  const skipped = [];
  for (const r of res.results) {
    const it = state.items.get(r.groupKey);
    if (!it) continue;
    if (r.action === 'deleted' || r.action === 'command') deleted += r.bytes;
    if (r.action === 'trashed') trashed += r.bytes;
    if (['deleted', 'trashed', 'command'].includes(r.action)) {
      it.paths = it.paths.filter((p) => p !== r.path);
      it.cleanedAs = r.action === 'trashed' ? 'trashed' : 'deleted';
    } else {
      skipped.push(`${label(it)}（${r.reason}）`);
    }
  }
  for (const it of targets) {
    // Every folder done → the stone turns to stars; partly done → keeps the rest
    if (!it.paths.length) { it.cleaned = it.cleanedAs; state.selected.delete(it.id); }
    else it.bytes = it.paths.reduce((s2, p) => s2 + (it.pathBytes[p] || 0), 0);
  }

  const parts = [];
  // Measured free-space change — unless something else wrote or freed space
  // meanwhile and the measurement is far off; then report what we deleted.
  const measuredOk = res.freedMeasured != null &&
    res.freedMeasured >= deleted * 0.5 && res.freedMeasured <= deleted * 1.5;
  if (deleted) parts.push(measuredOk ? `已释放 ${fmt(res.freedMeasured)}（实测）` : `已删除 ${fmt(deleted)}`);
  if (trashed) parts.push(`${fmt(trashed)} 移到了废纸篓，清空废纸篓后才释放`);
  if (skipped.length) parts.push(`跳过 ${[...new Set(skipped)].length} 项：${[...new Set(skipped)].join('、')}`);
  state.lastResult = (parts.join('。') || '没有清理任何内容') + '。';
  state.disk = res.disk || state.disk;
  state.cleaning = false;
  renderAll();
}

// ---------- helpers ----------
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function svgEl(tag, attrs, text) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

new ResizeObserver(() => renderGarden()).observe($('garden'));
renderAll();
// Protect list: if it can't be read, cleaning stays disabled (fails closed)
window.cleaner.loadProtected().then((r) => {
  state.protected = new Set(r.ids || []);
  state.protectError = r.ok ? null : r.error;
  renderAll();
});
// Show the disk overview straight away, before any scan.
window.cleaner.diskSpace().then((disk) => { state.disk = disk; renderAll(); });
