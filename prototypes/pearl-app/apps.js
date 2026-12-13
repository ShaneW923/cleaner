// The uninstall page: one list of apps, then the leftovers of apps already removed.
// Tick an app to pick it, open its row to see and untick its files. A file's tick only
// counts while its app is ticked; the App line's tick is the app's tick. Words are kept
// short; what a tag or kind means shows on hover, like the cleaner page.
// Uses helpers from renderer.js ($, el, fmt, withTip, hideTip).
(function () {
  const ui = { apps: null, gone: null, loading: false, sort: 'size', dir: 1, open: null, picked: new Set(), ticks: new Map(), done: null, busy: false };
  const short = (p) => p.replace(/^\/Users\/[^/]+/, '~');
  const sumOf = (xs) => xs.reduce((s, x) => s + (x.bytes || 0), 0);
  const ticksOf = (a) => ui.ticks.get(a.path);
  const whole = (a) => a.appBytes + sumOf(a.files);
  const moving = (a) => a.appBytes + sumOf(a.files.filter((f) => ticksOf(a).has(f.path)));
  const usedText = (d) => (d === null ? '无使用记录' : d === 0 ? '今天使用' : d < 30 ? `${d} 天前使用` : d < 365 ? `${Math.round(d / 30)} 个月前使用` : '超过一年未使用');
  const changedText = (d) => (d === 0 ? '今天修改' : d < 30 ? `${d} 天前修改` : d < 365 ? `${Math.round(d / 30)} 个月前修改` : '超过一年未修改');
  const icon = (a) => (a.gone ? el('span', 'ph gone') : a.icon ? Object.assign(el('img'), { src: a.icon, alt: '' }) : el('span', 'ph'));
  const tag = (text, title, tip, warn) => withTip(el('span', 'tag' + (warn ? ' warn' : ''), text), title, tip);
  const KIND_TIPS = {
    浏览器资料: '浏览记录、书签、密码和登录状态，默认保留',
    游戏库: '已安装的游戏和存档，默认保留',
    后台程序: 'App 安装在系统中的后台服务',
    沙盒数据: '受 macOS 保护，无法读取，不做处理',
  };
  // Warnings on a leftover (from leftovers.js); the background-program ones open Finder
  const GONE_TAGS = {
    daemonOn: ['后台程序仍在运行', 'App 已删除，但它安装的后台程序仍在运行。删除需要管理员密码，点击可在访达中显示，手动删除后重启生效。'],
    daemon: ['留有后台程序', 'App 已删除，但它安装的后台程序仍留在系统中。删除需要管理员密码，点击可在访达中显示，需手动删除。'],
    samename: ['装有同名 App', '这台 Mac 上有同名 App，这些文件可能属于旧版本。不确定时建议保留。'],
    recent: ['最近有修改', '这些文件在 30 天内有过修改，可能仍被其他程序使用。不确定时建议保留。'],
  };

  function setMode(apps) {
    document.body.classList.toggle('mode-apps', apps);
    $('cleanMain').hidden = apps;
    $('appsMain').hidden = !apps;
    $('modeClean').classList.toggle('on', !apps);
    $('modeApps').classList.toggle('on', apps);
    hideTip();
    if (apps && !ui.apps && !ui.loading) load();
  }
  $('modeClean').onclick = () => setMode(false);
  $('modeApps').onclick = () => setMode(true);

  // A leftover looks like an app with no bundle: its key is its bundle id
  function asApp(g) {
    return { gone: true, id: g.id, path: 'leftover:' + g.id, name: g.name, appBytes: 0, files: g.files.map((f) => ({ ...f, on: true })),
      changedDays: Math.max(0, Math.floor((Date.now() - g.mtimeMs) / 864e5)), tags: g.tags, daemons: g.daemons };
  }

  // Apps show as soon as they are read; leftovers take longer and fill in after
  async function load() {
    ui.loading = true;
    $('appRefresh').classList.add('spin');
    render();
    // Keep what was picked or open, by path, across a refresh
    const picked = new Set([...ui.picked].map((a) => a.path)), open = ui.open && ui.open.path;
    const take = (list) => {
      for (const a of list) ui.ticks.set(a.path, new Set(a.files.filter((f) => f.on).map((f) => f.path)));
      for (const a of list) if (picked.has(a.path)) ui.picked.add(a);
      if (open && !ui.open) ui.open = list.find((a) => a.path === open) || null;
    };
    ui.ticks.clear();
    ui.picked = new Set();
    ui.open = null;
    ui.gone = null;
    const gone = window.cleaner.listLeftovers().catch(() => []);
    const apps = await window.cleaner.listApps();
    take(apps);
    ui.apps = apps;
    render();
    const left = (await gone).map(asApp);
    take(left);
    ui.gone = left;
    ui.loading = false;
    $('appRefresh').classList.remove('spin');
    render();
  }
  $('appRefresh').onclick = () => { if (!ui.loading && !ui.busy) { ui.done = null; load(); } };
  withTip($('appRefresh'), '刷新', '重新读取 App 及其文件');

  // An app quit while the window was away: ask again which are running
  window.addEventListener('focus', async () => {
    if (!ui.apps || ui.busy || ui.loading || $('appsMain').hidden) return;
    const running = await window.cleaner.runningApps();
    const now = new Set(running || []);
    let changed = false;
    for (const a of ui.apps) {
      const r = running === null || now.has(a.path);
      if (r !== a.running) { a.running = r; changed = true; }
    }
    if (changed) render();
  });

  // Each sort has its natural first direction; clicking it again flips it.
  // The arrow points down for big → small and recent → old, up for A → Z.
  const ORDER = {
    size: { by: (x, y) => whole(y) - whole(x), arrow: 'down' },
    used: { by: (x, y) => (x.usedDays ?? x.changedDays ?? 1e9) - (y.usedDays ?? y.changedDays ?? 1e9), arrow: 'down' },
    name: { by: (x, y) => x.name.localeCompare(y.name, 'zh'), arrow: 'up' },
  };
  const ARROW = '<svg class="arr" viewBox="0 0 10 10" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 1.5v7M2 5.5l3 3 3-3"/></svg>';
  const sorts = [...document.querySelectorAll('[data-sort]')];
  for (const s of sorts) {
    s.dataset.label = s.textContent;
    s.onclick = () => { ui.dir = s.dataset.sort === ui.sort ? -ui.dir : 1; ui.sort = s.dataset.sort; render(); };
  }
  function sortButtons() {
    for (const s of sorts) {
      const on = s.dataset.sort === ui.sort;
      s.classList.toggle('on', on);
      s.innerHTML = '';
      s.textContent = s.dataset.label;
      if (!on) continue;
      s.insertAdjacentHTML('beforeend', ARROW);
      const down = (ORDER[ui.sort].arrow === 'down') === (ui.dir === 1);
      s.querySelector('.arr').classList.toggle('up', !down);
    }
  }

  // A wait with nothing to count: the star ring, three stars going round
  function waiting(text) {
    const box = el('div', 'ua-reading'), stage = el('div', 'stage');
    stage.append(starRing(18, 86, 4.5, true));
    box.append(stage, el('div', '', text));
    return box;
  }

  function render() {
    sortButtons();
    // Until the apps are read, the header waits and the ring holds the middle
    $('appsMain').classList.toggle('reading', !ui.apps);
    if (!ui.apps) {
      $('appList').replaceChildren(waiting('正在读取 App…'));
      $('appBar').replaceChildren();
      return;
    }
    const q = $('appSearch').value.trim().toLowerCase();
    const by = (x, y) => ui.dir * ORDER[ui.sort].by(x, y);
    const show = (xs) => xs.filter((a) => !q || a.name.toLowerCase().includes(q)).sort(by).map(appRow);
    $('appCount').textContent = ui.apps.length;
    $('appCaption').textContent = `共 ${fmt(ui.apps.reduce((s, a) => s + whole(a), 0))}`;
    const rows = show(ui.apps);
    const gone = ui.gone ? show(ui.gone) : [];
    // Leftovers take longer to find: a quiet line holds their place
    if (!ui.gone) {
      const h = el('div', 'ua-group'), seek = el('span', 'ua-seeking'), stage = el('span', 'stage');
      stage.append(starRing(6, 5, 1.6, true));
      seek.append(stage, '正在查找已卸载 App 的残留…');
      h.append(seek);
      rows.push(h);
    }
    if (gone.length) {
      const h = el('div', 'ua-group');
      h.append(el('span', '', '已卸载 App 的残留'), el('span', 'sub', `${ui.gone.length} 个 · ${fmt(ui.gone.reduce((s, a) => s + whole(a), 0))}`));
      rows.push(h, ...gone);
    }
    $('appList').replaceChildren(...rows);
    bar();
  }

  const pick = (a, on) => { on ? ui.picked.add(a) : ui.picked.delete(a); ui.done = null; render(); };
  const box = (checked, onchange) => Object.assign(el('input', 'check'), { type: 'checkbox', checked, onclick: (e) => e.stopPropagation(), onchange });

  function appRow(a) {
    const open = ui.open === a, on = ui.picked.has(a);
    const wrap = el('div', 'ua-app' + (open ? ' open' : '') + (on ? ' picked' : ''));
    const row = el('div', 'ua-row'), mid = el('div'), name = el('div', 'name');
    name.append(el('span', '', a.name));
    if (a.running) name.append(tag('运行中', '运行中', '卸载前会先退出，未保存的内容将丢失', true));
    for (const k of a.tags || []) {
      if (!GONE_TAGS[k]) continue;
      const t = tag(GONE_TAGS[k][0], GONE_TAGS[k][0], GONE_TAGS[k][1], true);
      if (k.startsWith('daemon') && a.daemons && a.daemons.length) {
        t.classList.add('link');
        t.onclick = (e) => { e.stopPropagation(); window.cleaner.reveal(a.daemons[0]); };
      }
      name.append(t);
    }
    mid.append(name, el('div', 'meta', `${fmt(whole(a))} · ${a.gone ? changedText(a.changedDays) : usedText(a.usedDays)}`));
    // The sum is what would go, so only for a ticked app
    row.append(box(on, (e) => pick(a, e.target.checked)), icon(a), mid, el('div', 'sum', open && on ? fmt(moving(a)) : ''));
    row.onclick = () => { ui.open = ui.open === a ? null : a; render(); };
    wrap.append(row);
    if (open) wrap.append(files(a, on));
    return wrap;
  }

  function line(cls, b, kind, p, size) {
    const r = el('div', 'ua-file ' + cls), k = el('span', 'k', kind);
    if (KIND_TIPS[kind]) { k.classList.add('tip'); withTip(k, kind, KIND_TIPS[kind]); }
    r.append(b || el('span'), k, el('span', 'p', p), el('span', 's', size));
    return r;
  }
  // The App line's tick is the app's tick. An unticked app shows its files
  // unticked; ticking one ticks the app too. Each file keeps its own tick,
  // so unticking and re-ticking the app restores them.
  function files(a, on) {
    const out = el('div', 'ua-files'), t = ticksOf(a);
    // Kind column: as wide as the longest kind here (Latin letters are narrower)
    const kinds = [...a.files.map((f) => f.kind), ...(a.gone ? [] : ['App']), ...(a.sandbox ? ['沙盒数据'] : [])];
    out.style.setProperty('--kw', Math.max(...kinds.map((k) => (/^[\x20-\x7e]+$/.test(k) ? k.length * 0.62 : k.length))) + 'em');
    if (!a.gone) out.append(line('', box(on, (e) => pick(a, e.target.checked)), 'App', short(a.path), fmt(a.appBytes)));
    for (const f of a.files) {
      const b = box(on && t.has(f.path), () => {
        if (!on) { ui.picked.add(a); t.add(f.path); ui.done = null; } else if (b.checked) t.add(f.path); else t.delete(f.path);
        render();
      });
      out.append(line(f.on ? '' : 'kept', b, f.kind, short(f.path), fmt(f.bytes)));
    }
    if (a.sandbox) out.append(line('info', null, '沙盒数据', short(a.sandbox), ''));
    return out;
  }

  const pickedList = () => [...(ui.apps || []), ...(ui.gone || [])].filter((a) => ui.picked.has(a));

  function bar() {
    const b = $('appBar'), left = el('div', 'left');
    if (ui.done && !ui.picked.size) { left.append(...ui.done); b.replaceChildren(left); return; }
    const list = pickedList(), apps = list.filter((a) => !a.gone).length, gone = list.length - apps;
    // Only leftovers picked: nothing is uninstalled, files go to the Trash
    const btn = el('button', 'primary', ui.busy ? '正在移到废纸篓…' : apps || !gone ? '卸载' : '移到废纸篓');
    btn.disabled = !list.length || ui.busy || ui.loading;
    if (list.length) {
      const what = [apps && `${apps} 个 App`, gone && `${gone} 份残留`].filter(Boolean).join('、');
      left.append(el('span', 'total', `已选 ${what} · ${fmt(list.reduce((s, a) => s + moving(a), 0))}`));
      const clear = el('button', 'link', '取消');
      clear.onclick = () => { ui.picked.clear(); render(); };
      left.append(clear);
    }
    btn.onclick = () => start(list);
    b.replaceChildren(left, btn);
  }

  // Ask which apps run right now, not when the list was drawn. If any of the
  // picked ones do, say they will be quit first; 取消 stops everything.
  async function start(list) {
    if (ui.busy) return;
    const running = await window.cleaner.runningApps();
    const now = new Set(running || []);
    for (const a of ui.apps) a.running = running === null || now.has(a.path);
    const quitting = list.filter((a) => !a.gone && a.running);
    if (!quitting.length) return run(list);
    render();
    const d = $('quitConfirm');
    $('quitNames').textContent = quitting.map((a) => a.name).join('、');
    $('quitNo').onclick = () => d.close();
    $('quitYes').onclick = () => { d.close(); run(list); };
    d.showModal();
  }

  async function run(list) {
    ui.busy = true;
    hideTip();
    bar();
    const apps = list.filter((a) => !a.gone), left = list.filter((a) => a.gone);
    const none = { results: [] };
    const [u, l] = await Promise.all([
      apps.length ? window.cleaner.uninstall(apps.map((a) => ({ path: a.path, files: [...ticksOf(a)] }))) : none,
      left.length ? window.cleaner.trashLeftovers(left.map((a) => ({ id: a.id, files: [...ticksOf(a)] }))) : none,
    ]);
    ui.busy = false;
    const results = u.results, lres = l.results;
    const trashed = [...results, ...lres].filter((r) => r.action === 'trashed');
    const gone = apps.filter((a) => results.some((r) => r.path === a.path && r.action === 'trashed'));
    // A leftover is done when every ticked file went
    for (const a of left) a.files = a.files.filter((f) => !lres.some((r) => r.path === f.path && r.action === 'trashed'));
    const cleared = left.filter((a) => !a.files.length);
    const done = [];
    for (const e of [u.error, l.error]) if (e) done.push(el('span', 'warn', e));
    if (trashed.length) {
      const what = [gone.length && `${gone.length} 个 App`, cleared.length && `${cleared.length} 份残留`].filter(Boolean).join('、');
      done.push(el('span', 'total', `已移到废纸篓${what ? ' ' + what : ''} · ${fmt(sumOf(trashed))}`));
    }
    for (const a of apps.filter((x) => !gone.includes(x))) {
      const r = results.find((x) => x.path === a.path);
      done.push(el('span', 'warn', `${a.name}：${r ? r.reason : '原因未知'}`));
    }
    const skipped = [
      ...results.filter((r) => r.action !== 'trashed' && r.path !== r.app && gone.some((a) => a.path === r.app)),
      ...lres.filter((r) => r.action !== 'trashed'),
    ];
    if (skipped.length) {
      done.push(tag(`跳过 ${skipped.length} 项`, '以下文件未移动', [...new Set(skipped.map((r) => `${short(r.path)}：${r.reason}`))].join('\n')));
    }
    ui.done = done;
    ui.apps = ui.apps.filter((a) => !gone.includes(a));
    ui.gone = ui.gone.filter((a) => !cleared.includes(a));
    ui.picked.clear();
    if (gone.includes(ui.open) || cleared.includes(ui.open)) ui.open = null;
    render();
  }

  ui.apps = window.cleaner.demoInitial.apps;
  ui.gone = window.cleaner.demoInitial.leftovers.map(asApp);
  for (const a of [...ui.apps, ...ui.gone]) {
    ui.ticks.set(a.path, new Set(a.files.filter((f) => f.on).map((f) => f.path)));
  }
  render();
  document.documentElement.classList.remove('demo-booting');
  $('appSearch').oninput = render;
  // Search is an icon until clicked
  const find = $('appFind'), q = $('appSearch');
  find.onclick = () => { find.classList.add('open'); q.focus(); };
  q.onblur = () => { if (!q.value) find.classList.remove('open'); };
  q.onkeydown = (e) => { if (e.key === 'Escape') { q.value = ''; render(); q.blur(); } };
})();
