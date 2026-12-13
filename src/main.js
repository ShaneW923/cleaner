const { app, BrowserWindow, ipcMain, shell, nativeTheme, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { scanCaches, folderSize } = require('./scanner');
const { runningAppPaths, buildAppIndex, appProcesses, quitProcesses, launchLabels } = require('./apps');
const uninstaller = require('./uninstall');
const { adminTrash } = require('./admin');
const cleaner = require('./cleaner');
const protect = require('./protect');
const oplog = require('./oplog');
const homebrew = require('./homebrew');
const { isInstalled, findLeftovers } = require('./leftovers');

// The app is called StarSweep. Saved settings (protected.json) stay in the
// folder the app used before the rename, so nothing is lost.
app.setPath('userData', path.join(app.getPath('appData'), 'cleaner'));
app.setName('StarSweep');

let win;
let currentScan = null;
// Scanner records from the latest scan, by groupKey. Cleaning works only from
// these — the UI sends row keys, never paths.
let lastScan = new Map();

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 860,
    minHeight: 540,
    title: 'StarSweep',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 13 },
    // The desktop shows through, blurred by macOS ("under-window" material);
    // the page lays a thin dark layer on top (see body in style.css).
    // In the background the window turns solid grey, like other apps.
    vibrancy: 'under-window',
    visualEffectState: 'followWindow',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

const iconCache = new Map();
async function appIcon(appPath) {
  if (!appPath) return null;
  if (iconCache.has(appPath)) return iconCache.get(appPath);
  let url = null;
  // app.getFileIcon returns a generic placeholder for most .app bundles on
  // recent macOS; QuickLook thumbnails give the real icon.
  try {
    const img = await nativeImage.createThumbnailFromPath(appPath, { width: 64, height: 64 });
    if (!img.isEmpty()) url = img.toDataURL();
  } catch {}
  if (!url) {
    try {
      const img = await app.getFileIcon(appPath, { size: 'normal' });
      if (!img.isEmpty()) url = img.toDataURL();
    } catch {}
  }
  iconCache.set(appPath, url);
  return url;
}

ipcMain.handle('scan:start', async () => {
  if (currentScan) currentScan.cancel();
  const send = (ch, data) => win && !win.isDestroyed() && win.webContents.send(ch, data);
  const records = new Map();
  lastScan = records;
  const scan = scanCaches({
    // Awaited by the scanner, so every item is sent before the scan reports done.
    onItem: async (item) => {
      if (!records.has(item.groupKey)) records.set(item.groupKey, []);
      records.get(item.groupKey).push(item);
      send('scan:item', { ...item, iconKind: item.iconPath?.endsWith('.app') ? 'app' : 'folder', icon: await appIcon(item.iconPath) });
    },
    onProgress: (p) => send('scan:progress', p),
  });
  currentScan = scan;
  try {
    const result = await scan.done;
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    if (currentScan === scan) currentScan = null;
  }
});

ipcMain.handle('scan:cancel', () => {
  if (currentScan) currentScan.cancel();
});

async function diskFree() {
  try {
    const s = await fs.statfs('/');
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

// Clean the rows with these group keys. Returns per-folder results plus the
// free space measured before and after (the real amount released).
ipcMain.handle('clean', async (_e, keys) => {
  const items = (Array.isArray(keys) ? keys : []).flatMap((k) => lastScan.get(k) || []);
  const before = await diskFree();
  const procs = new Set();
  const results = await cleaner.clean(items, {
    protect: await protect.load(protectFile(), legacyIgnoredFile()),
    runningApps: runningAppPaths,
    isInstalled,
    sizeOf: async (p) => (await folderSize(p, procs)).bytes,
    trash: (p) => shell.trashItem(p),
    remove: cleaner.removePath,
    runCommand: async (name) => (name === 'homebrew' ? homebrew.cleanup() : { ok: false, error: '未知命令' }),
  });
  try { await oplog.append(results); } catch {}
  const after = await diskFree();
  // Drop cleaned folders from the records so they can't be cleaned twice
  for (const r of results) {
    if (['deleted', 'trashed', 'command'].includes(r.action)) {
      const list = (lastScan.get(r.groupKey) || []).filter((it) => it.path !== r.path);
      list.length ? lastScan.set(r.groupKey, list) : lastScan.delete(r.groupKey);
    }
  }
  return {
    results,
    disk: after,
    freedMeasured: before && after ? Math.max(0, after.free - before.free) : null,
    logFile: oplog.LOG_FILE,
  };
});

// ---------- uninstalling apps ----------
// What the list showed, by app path. Uninstalling works only from these records.
const appDetails = new Map();

ipcMain.handle('apps:list', async () => {
  const procs = new Set();
  const [apps, running, index] = await Promise.all([uninstaller.listApps(), runningAppPaths(), buildAppIndex()]);
  const details = await uninstaller.appDetails(apps, index, async (p) => (await folderSize(p, procs)).bytes);
  appDetails.clear();
  const out = [];
  for (const d of details) {
    appDetails.set(d.path, d);
    const isRunning = running ? running.has(d.path) : true;
    // Part of it runs as the administrator: stopping it needs the password too
    const adminRun = isRunning && ((await appProcesses(d.path)) || []).some((p) => p.uid !== process.getuid());
    out.push({ ...d, running: isRunning, adminRun, icon: await appIcon(d.path) });
  }
  return out;
});

// Which apps are running now (the page asks again when the window comes back)
ipcMain.handle('apps:running', async () => {
  const running = await runningAppPaths();
  return running ? [...running] : null;
});

// picks: [{ path, files: [ticked file paths] }]
ipcMain.handle('apps:uninstall', async (_e, picks) => {
  const jobs = (Array.isArray(picks) ? picks : []).map((p) => p && appDetails.get(p.path) && {
    detail: appDetails.get(p.path), files: new Set(Array.isArray(p.files) ? p.files : []),
  }).filter(Boolean);
  if (!jobs.length) return { results: [], error: '数据已过期，请点刷新' };
  const results = await uninstaller.uninstallApps(jobs, {
    runningApps: runningAppPaths,
    bundleId: uninstaller.bundleId,
    blockedReason: uninstaller.blockedReason,
    adminReason: uninstaller.adminReason,
    processes: appProcesses,
    quit: quitProcesses,
    launchLabels,
    adminTrash,
    trash: (p) => shell.trashItem(p),
  });
  try { await oplog.append(results); } catch {}
  for (const r of results) if (r.path === r.app && r.action === 'trashed') appDetails.delete(r.app);
  return { results };
});

// ---------- leftovers of removed apps (shown on the uninstall page) ----------
// What the list showed, by bundle id. Trashing works only from these records.
let leftoverRecords = new Map();

ipcMain.handle('leftovers:list', async () => {
  const procs = new Set();
  let groups = [];
  try { groups = await findLeftovers(await buildAppIndex(), async (p) => (await folderSize(p, procs)).bytes); } catch {}
  leftoverRecords = new Map(groups.map((g) => [g.id, g]));
  return groups.map((g) => ({
    id: g.id, name: g.name, bytes: g.bytes, mtimeMs: g.mtimeMs, tags: g.tags.filter((t) => t !== 'leftover'),
    daemons: g.daemons, evidence: g.evidence,
    files: g.paths.map((p) => ({ path: p.full, bytes: p.bytes, kind: uninstaller.kindOf(p.full, false) })),
  }));
});

// picks: [{ id, files: [ticked file paths] }]. The cleaner re-checks each one:
// the app is still gone, the path is still that id's leftover, not a link, not grown.
ipcMain.handle('leftovers:trash', async (_e, picks) => {
  const items = [];
  for (const p of Array.isArray(picks) ? picks : []) {
    const g = p && leftoverRecords.get(p.id);
    if (!g) continue;
    const want = new Set(Array.isArray(p.files) ? p.files : []);
    for (const f of g.paths) {
      if (want.has(f.full)) items.push({ path: f.full, bytes: f.bytes, level: 'leftover', leftoverId: g.id, groupKey: `leftover:${g.id}` });
    }
  }
  if (!items.length) return { results: [], error: '数据已过期，请点刷新' };
  const procs = new Set();
  const results = await cleaner.clean(items, {
    protect: await protect.load(protectFile(), legacyIgnoredFile()),
    runningApps: async () => new Set(),
    isInstalled,
    sizeOf: async (p) => (await folderSize(p, procs)).bytes,
    trash: (p) => shell.trashItem(p),
    remove: cleaner.removePath,
  });
  try { await oplog.append(results); } catch {}
  for (const r of results) {
    if (r.action !== 'trashed') continue;
    const id = r.groupKey.slice('leftover:'.length), g = leftoverRecords.get(id);
    if (g) g.paths = g.paths.filter((f) => f.full !== r.path);
  }
  return { results };
});

ipcMain.handle('reveal', (_e, p) => shell.showItemInFolder(p));

// Protect list (formerly "ignore"): kept in the app's data folder,
// ~/Library/Application Support/cleaner/protected.json
const protectFile = () => path.join(app.getPath('userData'), 'protected.json');
const legacyIgnoredFile = () => path.join(app.getPath('userData'), 'ignored.json');
ipcMain.handle('protect:load', () => protect.load(protectFile(), legacyIgnoredFile()));
ipcMain.handle('protect:save', (_e, ids) => protect.save(protectFile(), ids));

// Free / total space on the startup disk.
ipcMain.handle('disk', diskFree);

nativeTheme.themeSource = 'dark'; // the interface is dark only
app.whenReady().then(() => {
  // When run with `npm start` the Dock would show Electron's icon
  if (app.dock) app.dock.setIcon(nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
