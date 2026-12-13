// Stands in for preload.js on the website: the real interface (src/renderer)
// runs against made-up data. Nothing here touches any file — scanning plays
// back a fixed list, cleaning and uninstalling only report success.
// Data shapes follow main.js; see there for what each call returns.
(function () {
  const GB = 1e9, MB = 1e6;
  const HOME = '/Users/demo';
  const DAY = 864e5;

  const icon = (name) => `icons/${name}.png`;
  const TOOL = icon('terminal'), SYSTEM = icon('settings');

  // ---------- 缓存清理 ----------
  // [name, kind, type, bytes, folder, extra]
  const C = `${HOME}/Library/Caches`;
  const ITEMS = [
    // 推荐清理
    { displayName: 'CocoaPods', type: 'download', level: 'recommend', bytes: 8.42 * GB, path: `${C}/CocoaPods`, icon: TOOL },
    { displayName: 'npm', type: 'download', level: 'recommend', bytes: 3.08 * GB, path: `${HOME}/.npm/_cacache`, icon: TOOL },
    { displayName: 'Gradle', type: 'download', level: 'recommend', bytes: 2.21 * GB, path: `${HOME}/.gradle/caches`, icon: TOOL },
    { displayName: 'Homebrew', type: 'oldversion', level: 'recommend', bytes: 1.87 * GB, path: `${C}/Homebrew`, icon: TOOL, groupKey: 'cmd:homebrew' },
    { displayName: '日志', type: 'log', level: 'recommend', bytes: 640 * MB, path: `${HOME}/Library/Logs`, icon: SYSTEM },
    { displayName: 'ChatGPT', type: 'installer', level: 'recommend', bytes: 312 * MB, path: `${C}/com.openai.chat.ShipIt`, icon: icon('chatgpt') },
    { displayName: '崩溃报告', type: 'crash', level: 'recommend', bytes: 184 * MB, path: `${HOME}/Library/Logs/DiagnosticReports`, icon: SYSTEM },
    // 可以清理
    { displayName: '微信', type: 'chat', level: 'ok', bytes: 6.81 * GB, path: `${HOME}/Library/Containers/com.tencent.xinWeChat/Data/Library/Caches`, icon: icon('wechat'), tags: ['media'],
      reason: '聊天 App 的缓存，约 70% 是图片和视频，可能含聊天原图；过期的原图删除后可能无法找回' },
    { displayName: 'Google Chrome', type: 'web', level: 'ok', bytes: 2.63 * GB, path: `${C}/Google/Chrome`, icon: icon('chrome'), running: true },
    { displayName: '飞书', type: 'chat', level: 'ok', bytes: 1.93 * GB, path: `${C}/com.bytedance.lark`, icon: icon('lark'), tags: ['maybechat'],
      reason: '聊天 App 的缓存，可能含收到的图片和文件，删除后需重新下载' },
    { displayName: 'Figma', type: 'web', level: 'ok', bytes: 1.08 * GB, path: `${HOME}/Library/Application Support/Figma/Cache`, icon: icon('figma') },
    { displayName: 'Steam', type: 'network', level: 'ok', bytes: 706 * MB, path: `${C}/com.valvesoftware.steam`, icon: icon('steam') },
    { displayName: 'ChatGPT', type: 'appcache', level: 'ok', bytes: 561 * MB, path: `${C}/com.openai.chat`, icon: icon('chatgpt') },
    { displayName: 'pip', type: 'toolcache', level: 'ok', bytes: 452 * MB, path: `${C}/pip`, icon: TOOL },
    // 不建议清理
    { displayName: 'com.apple.Safari', type: 'system', level: 'keep', bytes: 512 * MB, path: `${C}/com.apple.Safari`, icon: SYSTEM },
    { displayName: 'GeoServices', type: 'system', level: 'keep', bytes: 236 * MB, path: `${C}/GeoServices`, icon: SYSTEM },
    { displayName: 'com.apple.ap.adprivacyd', type: 'system', level: 'keep', bytes: 98 * MB, path: `${C}/com.apple.ap.adprivacyd`, icon: SYSTEM },
  ];
  const REASONS = {
    installer: 'App 自动更新时下载的安装包，更新完成后不再需要',
    download: '开发工具下载的安装包和依赖，需要时会自动重新下载',
    build: '编译时生成的中间文件，下次编译时重新生成',
    crash: 'App 崩溃时生成的报告，删除不影响使用',
    oldversion: 'Homebrew 升级后留下的旧版本和过期下载，由 Homebrew 自带命令清理，不影响当前版本',
    log: '运行日志，删除不影响使用',
    web: '网页、图片和脚本的缓存，删除后首次打开网页会稍慢',
    image: '缩略图、封面等图片，删除后会重新下载',
    network: 'App 联网时缓存的数据，删除后会重新获取',
    chat: '聊天 App 的缓存，可能含收到的图片和文件，删除后需重新下载',
    appcache: 'App 自身的缓存，下次打开时重建，首次会稍慢',
    toolcache: '命令行工具的缓存，需要时会重建',
    model: '已下载的 AI 模型，删除后需重新下载，体积可能很大',
    system: 'macOS 系统组件的缓存，由系统自行管理，清理收益很小',
  };
  // What the scanner would send for each folder
  function record(d) {
    const tags = [d.type, ...(d.tags || [])];
    let reason = d.reason || REASONS[d.type];
    if (d.running) {
      tags.push('running');
      reason += `。${d.displayName} 正在运行，清理时会跳过，退出后重新扫描即可清理`;
    }
    return {
      folder: d.path.split('/').pop(), path: d.path, bytes: Math.round(d.bytes),
      displayName: d.displayName, appName: d.displayName, appRunning: Boolean(d.running),
      level: d.level, reason, tags, icon: d.icon, iconKind: 'app',
      groupKey: d.groupKey || d.path,
    };
  }

  const DISK_TOTAL = 494.38 * GB, DISK_FREE = 61.27 * GB;
  let free = DISK_FREE;
  let records = new Map(ITEMS.map(record).map((r) => [r.groupKey, r])); // groupKey → record, from the latest scan

  const listeners = { item: [], progress: [] };
  let scan = null;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // Scanning: the same folders every time, a few at a time, in about three seconds
  async function startScan() {
    if (scan) scan.cancelled = true;
    const me = (scan = { cancelled: false });
    free = DISK_FREE;
    records = new Map();
    // Visit order: not by size, so the list fills in naturally
    const order = ITEMS.map((d, i) => [d, (i * 7) % ITEMS.length]).sort((a, b) => a[1] - b[1]).map(([d]) => d);
    const total = order.length + 6; // a few places with nothing to report
    let done = 0;
    for (const d of order) {
      await wait(90 + ((done * 37) % 70));
      if (me.cancelled) return { ok: true, cancelled: true };
      const rec = record(d);
      records.set(rec.groupKey, rec);
      listeners.item.forEach((fn) => fn(rec));
      done++;
      listeners.progress.forEach((fn) => fn({ done, total, current: rec.folder }));
      if (done % 4 === 0) {
        await wait(120);
        done++;
        listeners.progress.forEach((fn) => fn({ done, total, current: 'Caches' }));
      }
    }
    while (done < total) {
      await wait(60);
      done++;
      listeners.progress.forEach((fn) => fn({ done, total, current: 'Logs' }));
    }
    if (scan === me) scan = null;
    return { ok: true, cancelled: false };
  }

  // Cleaning: running apps are skipped; recommended rows are "deleted", the rest "trashed"
  async function clean(keys) {
    await wait(700);
    const results = [];
    let deleted = 0;
    for (const key of keys) {
      const r = records.get(key);
      if (!r) continue;
      if (r.appRunning) {
        results.push({ path: r.path, groupKey: key, action: 'skipped', bytes: 0, reason: '运行中' });
        continue;
      }
      const action = key === 'cmd:homebrew' ? 'command' : r.level === 'recommend' ? 'deleted' : 'trashed';
      if (action !== 'trashed') deleted += r.bytes;
      results.push({ path: r.path, groupKey: key, action, bytes: r.bytes });
      records.delete(key);
    }
    free += deleted;
    return { results, disk: { free, total: DISK_TOTAL }, freedMeasured: deleted };
  }

  // ---------- 卸载 App ----------
  const lib = (dir, name) => `${HOME}/Library/${dir}/${name}`;
  const f = (path, bytes, kind, on = true) => ({ path, bytes: Math.round(bytes), kind, data: kind === '数据' || kind === '浏览器资料', root: false, on });
  const APPS = [
    { name: 'Google Chrome', id: 'com.google.Chrome', icon: icon('chrome'), appBytes: 1.32 * GB, usedDays: 0, running: true, files: [
      f(lib('Application Support', 'Google/Chrome'), 2.41 * GB, '浏览器资料', false), f(lib('Caches', 'Google/Chrome'), 2.63 * GB, '缓存'),
      f(lib('Preferences', 'com.google.Chrome.plist'), 0.1 * MB, '设置')] },
    { name: 'Steam', id: 'com.valvesoftware.steam', icon: icon('steam'), appBytes: 0.42 * GB, usedDays: 210, files: [
      f(lib('Application Support', 'Steam'), 38.6 * GB, '游戏库', false), f(lib('Caches', 'com.valvesoftware.steam'), 706 * MB, '缓存')] },
    { name: '微信', id: 'com.tencent.xinWeChat', icon: icon('wechat'), appBytes: 0.61 * GB, usedDays: 0, running: true, files: [
      f(`${HOME}/Library/Containers/com.tencent.xinWeChat`, 14.2 * GB, '数据')] },
    { name: 'Figma', id: 'com.figma.Desktop', icon: icon('figma'), appBytes: 0.48 * GB, usedDays: 1, files: [
      f(lib('Application Support', 'Figma'), 1.21 * GB, '数据'), f(lib('Preferences', 'com.figma.Desktop.plist'), 0.1 * MB, '设置')] },
    { name: '飞书', id: 'com.bytedance.lark', icon: icon('lark'), appBytes: 0.83 * GB, usedDays: 6, files: [
      f(lib('Application Support', 'Lark'), 1.04 * GB, '数据'), f(lib('Caches', 'com.bytedance.lark'), 1.93 * GB, '缓存')] },
    { name: 'ChatGPT', id: 'com.openai.chat', icon: icon('chatgpt'), appBytes: 0.18 * GB, usedDays: 1, files: [
      f(lib('Application Support', 'com.openai.chat'), 96 * MB, '数据'), f(lib('Caches', 'com.openai.chat'), 561 * MB, '缓存')] },
  ];
  const LEFTOVERS = [
    { id: 'notion.id', name: 'Notion', mtimeMs: Date.now() - 140 * DAY, tags: [], daemons: [], files: [
      f(lib('Application Support', 'Notion'), 612 * MB, '数据'), f(lib('Caches', 'notion.id'), 388 * MB, '缓存'),
      f(lib('Preferences', 'notion.id.plist'), 0.1 * MB, '设置')] },
    { id: 'com.adobe.acc', name: 'Adobe Creative Cloud', mtimeMs: Date.now() - 300 * DAY, tags: ['daemon'], daemons: ['/Library/LaunchDaemons/com.adobe.ARMDC.SMJobBlessHelper.plist'], files: [
      f(lib('Application Support', 'Adobe'), 1.36 * GB, '数据'), f(lib('Logs', 'CreativeCloud'), 41 * MB, '缓存')] },
    { id: 'com.loom.desktop', name: 'Loom', mtimeMs: Date.now() - 9 * DAY, tags: ['recent'], daemons: [], files: [
      f(lib('Application Support', 'Loom'), 264 * MB, '数据'), f(lib('Caches', 'com.loom.desktop'), 58 * MB, '缓存')] },
  ];
  let apps = null, leftovers = null;
  const running = () => new Set((apps || APPS).filter((a) => a.running).map((a) => `/Applications/${a.name}.app`));

  async function listApps() {
    await wait(900);
    return (apps = initialApps());
  }
  function initialApps() {
    return APPS.map((a) => ({
      ...a, path: `/Applications/${a.name}.app`, appBytes: Math.round(a.appBytes), sandbox: null,
      adminRun: false, files: a.files.map((x) => ({ ...x })),
    }));
  }
  async function listLeftovers() {
    await wait(1600);
    return (leftovers = initialLeftovers());
  }
  function initialLeftovers() {
    return LEFTOVERS.map((g) => ({ ...g, bytes: g.files.reduce((s, x) => s + x.bytes, 0), evidence: [], files: g.files.map((x) => ({ ...x })) }));
  }
  async function uninstall(picks) {
    await wait(900);
    const results = [];
    for (const p of picks) {
      const a = (apps || []).find((x) => x.path === p.path);
      if (!a) continue;
      results.push({ app: a.path, path: a.path, action: 'trashed', bytes: a.appBytes });
      for (const file of a.files) if (p.files.includes(file.path)) results.push({ app: a.path, path: file.path, action: 'trashed', bytes: file.bytes });
      a.running = false;
    }
    return { results };
  }
  async function trashLeftovers(picks) {
    await wait(700);
    const results = [];
    for (const p of picks) {
      const g = (leftovers || []).find((x) => x.id === p.id);
      if (!g) continue;
      for (const file of g.files) if (p.files.includes(file.path)) results.push({ path: file.path, groupKey: `leftover:${g.id}`, action: 'trashed', bytes: file.bytes });
    }
    return { results };
  }

  // Synchronous snapshots let the assembled demo render before its first paint.
  // User-triggered scans and refreshes still use the timed methods above.
  apps = initialApps();
  leftovers = initialLeftovers();
  let protectedIds = [];
  window.cleaner = {
    demoInitial: { disk: { free, total: DISK_TOTAL }, apps, leftovers },
    startScan,
    cancelScan: () => { if (scan) scan.cancelled = true; scan = null; },
    clean,
    reveal: () => {},
    diskSpace: async () => ({ free, total: DISK_TOTAL }),
    listApps,
    runningApps: async () => [...running()],
    uninstall,
    listLeftovers,
    trashLeftovers,
    loadProtected: async () => ({ ok: true, ids: protectedIds }),
    saveProtected: async (ids) => { protectedIds = ids; return { ok: true }; },
    onItem: (fn) => {
      listeners.item.push(fn);
      records.forEach(fn);
    },
    onProgress: (fn) => listeners.progress.push(fn),
  };
})();
