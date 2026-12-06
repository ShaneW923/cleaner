// Uninstalling apps: the bundle and the files in ~/Library tied to it, all to
// the Trash. What is ticked by default follows one rule: files under the app's
// bundle id and its own data folder go with it; a browser's profile is kept
// unless the user ticks it, and so is a game library. Sandbox containers and background programs in
// /Library are only pointed at. Apps that belong to the administrator are
// moved through macOS's password dialog (see admin.js).
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { HOME } = require('./locations');
const { LEFTOVER_ROOTS, SYSTEM_DIRS, idOf, systemPrograms } = require('./leftovers');
const { matchApp } = require('./apps');

const APP_DIRS = ['/Applications', path.join(HOME, 'Applications')];
const LIB = path.join(HOME, 'Library');
const SUPPORT = path.join(LIB, 'Application Support');
// Shared by all users of this Mac; some apps keep data here under their name
const SHARED = '/Users/Shared';
// Guarded by macOS: listed so the user knows, never touched
const SANDBOX_ROOTS = ['Containers', 'Group Containers'].map((d) => path.join(LIB, d));
const DAY = 24 * 3600 * 1000;

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout)));
  });
}
async function list(dir) {
  try { return await fs.readdir(dir); } catch { return []; }
}
const plist = (app, key, fmt = 'raw') => run('plutil', ['-extract', key, fmt, '-o', '-', path.join(app, 'Contents', 'Info.plist')]);
const bundleId = async (app) => (await plist(app, 'CFBundleIdentifier')).trim();

// Apple's own apps that are installed like any other (sold on the App Store),
// so they may go. Every other com.apple app is part of macOS. Same list as Mole.
const APPLE_REMOVABLE = [/^com\.apple\.dt\./i, /^com\.apple\.FinalCut/i, /^com\.apple\.(Motion|Compressor|iMovie|Playgrounds)$/i,
  /^com\.apple\.logic/i, /^com\.apple\.garageband/i, /^com\.apple\.iWork\./i, /^com\.apple\.MainStage/i, /^com\.apple\.server\./i];

// Why an app can't be uninstalled here at all, or null. Such apps are not listed.
async function blockedReason(app, id) {
  if (!id) return '读不到这个 App 的信息';
  if (/^com\.apple\./i.test(id) && !APPLE_REMOVABLE.some((r) => r.test(id))) return 'macOS 自带，不能卸载';
  return null;
}

// Why removing the app itself needs the administrator password, or null.
// Its files in ~/Library are still the user's and go to the Trash as usual.
async function adminReason(app) {
  try { await fs.access(path.join(app, 'Contents', '_MASReceipt')); return 'App Store 装的'; } catch {}
  const st = await fs.stat(app);
  return st.uid === process.getuid() ? null : '属于系统管理员';
}

// Apps in the Applications folders that may be uninstalled: [{ path, name, id, version, usedDays, browser, admin }]
// Parts of macOS are left out entirely, like Mole does.
async function listApps(now = Date.now()) {
  const out = [];
  for (const dir of APP_DIRS) {
    for (const name of await list(dir)) {
      if (!name.endsWith('.app')) continue;
      const app = path.join(dir, name);
      try {
        const st = await fs.lstat(app);
        if (st.isSymbolicLink() || !st.isDirectory()) continue;
      } catch { continue; }
      const id = await bundleId(app);
      if (await blockedReason(app, id)) continue;
      const used = Date.parse((await run('mdls', ['-name', 'kMDItemLastUsedDate', '-raw', app])).trim());
      out.push({
        path: app, name: name.slice(0, -4), id,
        version: (await plist(app, 'CFBundleShortVersionString')).trim(),
        usedDays: Number.isFinite(used) ? Math.max(0, Math.floor((now - used) / DAY)) : null,
        // A browser opens web links; its data folder is a profile (history, passwords)
        browser: /"https?"/.test(await plist(app, 'CFBundleURLTypes', 'json')),
        admin: await adminReason(app),
      });
    }
  }
  return out;
}

// Does a name in ~/Library belong to this app's bundle id (and not to another
// installed app with a longer id, like com.foo.app.pro next to com.foo.app)?
function ownedBy(name, id, otherIds) {
  const own = idOf(name);
  const lid = id.toLowerCase();
  if (!own || !(own === lid || own.startsWith(lid + '.'))) return false;
  return ![...otherIds].some((o) => o !== lid && o.startsWith(lid + '.') && (own === o || own.startsWith(o + '.')));
}

// What a file is, in one of a few words: 数据, 设置, 缓存 (and 浏览器资料 / 游戏库 /
// 后台程序, set where they are found)
function kindOf(p, data, browser) {
  if (data) return browser ? '浏览器资料' : '数据';
  const root = path.basename(path.dirname(p));
  if (['Caches', 'HTTPStorages', 'WebKit', 'Logs'].includes(root)) return '缓存';
  if (['Preferences', 'Saved Application State'].includes(root)) return '设置';
  return '数据';
}

// What uninstalling each app would touch, reading ~/Library once for all of them.
//   apps: from listApps; index: from buildAppIndex; sizeOf(path) → bytes
// Adds to each app: appBytes, files: [{ path, bytes, kind, data, root, on }], sandbox (a path or null)
//   root: the file belongs to the administrator (a background program in /Library,
//         or something it wrote into ~/Library) and is moved in the password step
async function appDetails(apps, index, sizeOf) {
  const otherIds = new Set(index.byId.keys());
  const roots = await Promise.all(LEFTOVER_ROOTS.map(async (r) => [r, await list(r)]));
  const support = await list(SUPPORT);
  const shared = await list(SHARED);
  const me = process.getuid();
  const sandboxes = (await Promise.all(SANDBOX_ROOTS.map(async (r) => (await list(r)).map((n) => path.join(r, n))))).flat();
  const daemons = await systemPrograms();
  const sized = async (p, more) => {
    let st;
    try { st = await fs.lstat(p); } catch { return null; }
    if (st.isSymbolicLink()) return null;
    return { path: p, bytes: await sizeOf(p), root: st.uid !== me, ...more };
  };
  const out = [];
  for (const a of apps) {
    const files = [];
    for (const [root, names] of roots) {
      for (const n of names) {
        if (!ownedBy(n, a.id, otherIds)) continue;
        const p = path.join(root, n);
        const f = await sized(p, { kind: kindOf(p, false), data: false, on: true });
        if (f) files.push(f);
      }
    }
    const named = [...support.map((n) => [SUPPORT, n]), ...shared.map((n) => [SHARED, n])];
    for (const [dir, n] of named) {
      if (n.includes('.') || n.startsWith('@')) continue;
      const hit = matchApp(n, index);
      if (!hit || hit.path !== a.path) continue;
      const p = path.join(dir, n);
      // Steam keeps the games themselves here: they are not the app's data
      const games = await fs.access(path.join(p, 'steamapps')).then(() => true, () => false);
      const f = await sized(p, { kind: games ? '游戏库' : kindOf(p, true, a.browser), data: true, on: !a.browser && !games });
      if (f) files.push(f);
    }
    // Background programs it installed for the whole system
    for (const d of daemons.filter((x) => ownedBy(x.label, a.id, otherIds))) {
      for (const p of d.files) {
        const f = await sized(p, { kind: '后台程序', data: false, on: true });
        if (f) files.push({ ...f, root: true });
      }
    }
    files.sort((x, y) => y.bytes - x.bytes);
    const sandbox = sandboxes.find((p) => ownedBy(path.basename(p).replace(/^group\./i, '').replace(/^[A-Z0-9]{10}\./, ''), a.id, otherIds)) || null;
    out.push({ ...a, appBytes: await sizeOf(a.path), files, sandbox });
  }
  return out;
}

// May this path be trashed as part of uninstalling this app?
function isUninstallTarget(p, detail) {
  const resolved = path.resolve(p);
  if (resolved === detail.path) return APP_DIRS.includes(path.dirname(resolved)) && resolved.endsWith('.app');
  const f = detail.files.find((x) => x.path === resolved);
  if (!f) return false;
  const dir = path.dirname(resolved), name = path.basename(resolved);
  if (f.data) return (dir === SUPPORT || dir === SHARED) && !name.includes('.');
  if (SYSTEM_DIRS.includes(dir)) return ownedBy(name, detail.id, new Set());
  return LEFTOVER_ROOTS.includes(dir) && ownedBy(name, detail.id, new Set());
}

// Uninstall from the list's own records.
//   jobs: [{ detail, files: Set of ticked file paths }]
//   deps: { runningApps(): Set|null, bundleId(app), blockedReason(app, id), adminReason(app),
//           processes(app) → [{ pid, uid }] | null, quit(app) → how many still run,
//           launchLabels(app) → { gui, system }, trash(path), adminTrash([{ app, extra, gui, system }]) → Map path → null | reason }
// A running app is quit first. If part of it runs as the administrator, or it
// won't quit, it is stopped and moved in the password step instead, where
// launchd is told to stop restarting it. Every app that needs the password is
// moved in one prompt. An app's files go only once the app itself is gone.
// Returns [{ app, path, action: trashed|skipped|failed, bytes, reason }]
async function uninstallApps(jobs, deps) {
  const results = [];
  const ready = [];
  const running = await deps.runningApps();
  for (const { detail, files } of jobs) {
    const ticked = detail.files.filter((f) => files.has(f.path));
    const all = [{ path: detail.path, bytes: detail.appBytes }, ...ticked];
    const skip = (reason) => results.push(...all.map((f) => ({ app: detail.path, path: f.path, action: 'skipped', bytes: f.bytes, reason })));
    // Checked again now, not trusted from when the list was drawn
    if (running === null) { skip('无法确认 App 是否在运行'); continue; }
    let id;
    try { id = await deps.bundleId(detail.path); } catch { id = ''; }
    if (!id) { skip('App 已经不在了'); continue; }
    if (id !== detail.id) { skip('App 已经变了，请重新打开这一页'); continue; }
    const blocked = await deps.blockedReason(detail.path, id);
    if (blocked) { skip(blocked); continue; }
    if (!isUninstallTarget(detail.path, detail)) { skip('不在允许的位置'); continue; }
    try {
      if ((await fs.lstat(detail.path)).isSymbolicLink()) { skip('这是一个替身'); continue; }
    } catch { skip('App 已经不在了'); continue; }
    let admin = Boolean(await deps.adminReason(detail.path));
    // Files of the administrator's can only be moved in the password step
    if (ticked.some((f) => f.root)) admin = true;
    if (running.has(detail.path)) {
      const procs = await deps.processes(detail.path);
      if (procs === null) { skip('无法确认 App 是否在运行'); continue; }
      // The administrator's processes can only be stopped in the password step
      if (procs.some((p) => p.uid !== process.getuid())) admin = true;
      // Ask the user's own processes to stop first, so they can close properly
      if ((await deps.quit(detail.path)) > 0) admin = true;
    }
    if (admin && path.dirname(detail.path) !== '/Applications') { skip(running.has(detail.path) ? '没能退出它，请自己退出后再试' : '不在允许的位置'); continue; }
    ready.push({ detail, ticked, admin });
  }

  const asked = ready.filter((r) => r.admin);
  const items = [];
  for (const r of asked) {
    const extra = r.ticked.filter((f) => f.root && isUninstallTarget(f.path, r.detail)).map((f) => f.path);
    const labels = await deps.launchLabels(r.detail.path);
    // A background program being removed is stopped first, wherever its program lives
    const label = (dir) => extra.filter((p) => path.dirname(p) === dir && p.endsWith('.plist')).map((p) => path.basename(p, '.plist'));
    items.push({ app: r.detail.path, extra,
      gui: [...new Set([...labels.gui, ...label('/Library/LaunchAgents')])],
      system: [...new Set([...labels.system, ...label('/Library/LaunchDaemons')])] });
  }
  const adminDone = items.length ? await deps.adminTrash(items) : new Map();
  for (const { detail, ticked, admin } of ready) {
    let why = null;
    if (admin) {
      why = adminDone.has(detail.path) ? adminDone.get(detail.path) : '没能移走';
    } else {
      try { await deps.trash(detail.path); } catch (e) { why = e.message; }
    }
    if (why !== null) {
      results.push({ app: detail.path, path: detail.path, action: 'failed', bytes: 0, reason: why });
      results.push(...ticked.map((f) => ({ app: detail.path, path: f.path, action: 'skipped', bytes: f.bytes, reason: 'App 本身没能移走' })));
      continue;
    }
    results.push({ app: detail.path, path: detail.path, action: 'trashed', bytes: detail.appBytes });
    for (const f of ticked) {
      const r = { app: detail.path, path: f.path, bytes: f.bytes };
      if (f.root) {
        const why = admin && adminDone.has(f.path) ? adminDone.get(f.path) : '需要管理员密码';
        results.push(why === null ? { ...r, action: 'trashed' } : { ...r, action: 'failed', bytes: 0, reason: why });
        continue;
      }
      if (!isUninstallTarget(f.path, detail)) { results.push({ ...r, action: 'skipped', reason: '不在允许的位置' }); continue; }
      try {
        if ((await fs.lstat(f.path)).isSymbolicLink()) { results.push({ ...r, action: 'skipped', reason: '这是一个替身' }); continue; }
      } catch { results.push({ ...r, action: 'skipped', bytes: 0, reason: '已经不存在了' }); continue; }
      try {
        await deps.trash(f.path);
        results.push({ ...r, action: 'trashed' });
      } catch (e) {
        results.push({ ...r, action: 'failed', bytes: 0, reason: e.message });
      }
    }
  }
  return results;
}

module.exports = { listApps, appDetails, uninstallApps, ownedBy, kindOf, isUninstallTarget, blockedReason, adminReason, bundleId };
