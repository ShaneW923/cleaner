// Leftovers of apps that are no longer installed: files in ~/Library still
// named after an app's bundle id. Matching is by identity (the bundle id),
// never by name or size, so a vendor folder like "Google" or a game's save
// folder is never taken for a leftover.
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { HOME } = require('./locations');

const LIB = path.join(HOME, 'Library');
// Where apps keep files under their bundle id. Each child is one candidate.
// Not Containers / Group Containers: macOS guards those, and a container's
// name doesn't always say which app it belongs to.
const LEFTOVER_ROOTS = ['Application Support', 'Preferences', 'Saved Application State', 'HTTPStorages', 'WebKit', 'Caches', 'Logs']
  .map((d) => path.join(LIB, d));
// Background programs an app installed for the whole system. Removing them
// needs an administrator, so we only point at them.
const SYSTEM_DIRS = ['/Library/LaunchDaemons', '/Library/LaunchAgents', '/Library/PrivilegedHelperTools'];

// Ids that belong to SDKs or macOS, not to an app (written by apps that are still installed),
// and games (their folders hold saves)
const NOT_AN_APP = /^(com\.apple\.|apple\.|systemgroup\.|com\.launchdarkly\.|com\.segment\.|io\.sentry|com\.google\.keystone|com\.hackemist\.|com\.onevcat\.|unity\.)/i;
const RECENT_DAYS = 30;
const DAY = 24 * 3600 * 1000;

// "com.west2online.ClashX.plist" → "com.west2online.clashx", or null if the
// name isn't a bundle id
function idOf(name) {
  const base = name.replace(/\.(plist|savedState|binarycookies)$/i, '');
  if (!/^[a-z][\w-]*(\.[\w-]+){2,}$/i.test(base) || NOT_AN_APP.test(base)) return null;
  return base.toLowerCase();
}

// Is this id (or a part of it, or a longer id it is part of) still installed?
// "com.foo.app.helper" is owned by com.foo.app; com.foo.app owns "com.foo.app.helper".
function isOwned(id, installed) {
  const parts = id.split('.');
  for (let n = parts.length; n >= 3; n--) if (installed.has(parts.slice(0, n).join('.'))) return true;
  for (const other of installed) if (other.startsWith(id + '.')) return true;
  return false;
}

// "com.netease.uumac" → "uumac（netease）"; LaunchServices' name for the app wins if known
function nameOf(id, original, past) {
  if (past) return path.basename(past, '.app').replace(/\s+[\d.]+$/, '');
  const parts = original.replace(/\.(plist|savedState|binarycookies)$/i, '').split('.');
  const generic = /^(app|mac|macos|osx|client|desktop|main)$/i;
  const product = generic.test(parts[parts.length - 1]) && parts.length > 3 ? parts[parts.length - 2] : parts[parts.length - 1];
  return `${product}（${parts[1]}）`;
}

// Pure decision, so it can be tested.
//   entries: [{ full, name, bytes, mtimeMs }] — children of LEFTOVER_ROOTS
//   installed: Set of lowercase bundle ids still on this Mac
//   past: Map id → path of an app LaunchServices remembers but that is gone
//   installedNames: Set of lowercase names of installed apps
//   installedApps: Map lowercase bundle id → name, for naming same-vendor apps in the evidence
//   daemons: [{ label, files: [path], running }] — from SYSTEM_DIRS
// Returns [{ id, name, paths: [{ full, bytes }], bytes, mtimeMs, tags, daemons, evidence }]
function judge({ entries, installed, past = new Map(), installedNames = new Set(), installedApps = new Map(), daemons = [], now = Date.now() }) {
  const groups = new Map();
  for (const e of entries) {
    const id = idOf(e.name);
    if (!id || isOwned(id, installed)) continue;
    const g = groups.get(id) || { id, original: e.name, paths: [], roots: new Set(), bytes: 0, mtimeMs: 0 };
    g.paths.push({ full: e.full, bytes: e.bytes });
    g.roots.add(path.dirname(e.full));
    g.bytes += e.bytes;
    g.mtimeMs = Math.max(g.mtimeMs, e.mtimeMs || 0);
    groups.set(id, g);
  }
  const out = [];
  for (const g of groups.values()) {
    const pastPath = past.get(g.id);
    // A lone file could be anything that borrowed the id; an app leaves files in
    // several places, or LaunchServices remembers it
    if (g.roots.size < 2 && !pastPath) continue;
    if (pastPath && /\/steamapps\//i.test(pastPath)) continue; // a game: its files are saves
    const name = nameOf(g.id, g.original, pastPath);
    const own = daemons.filter((d) => d.label === g.id || d.label.startsWith(g.id + '.'));
    const tags = ['leftover'];
    if (own.length) tags.push(own.some((d) => d.running) ? 'daemonOn' : 'daemon');
    if (installedNames.has(name.toLowerCase())) tags.push('samename');
    if (now - g.mtimeMs < RECENT_DAYS * DAY) tags.push('recent');
    out.push({ id: g.id, name, paths: g.paths, bytes: g.bytes, mtimeMs: g.mtimeMs, tags, daemons: own.map((d) => d.files).flat(),
      evidence: evidence(g, pastPath, installedApps) });
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

// Why we think it's a leftover, in words the user can check
function evidence(g, pastPath, installedApps) {
  const d = new Date(g.mtimeMs), vendor = g.id.split('.').slice(0, 2).join('.') + '.';
  const kin = [...new Set([...installedApps].filter(([id]) => id.startsWith(vendor)).map(([, n]) => n))];
  let s = `找不到编号为 ${g.id} 的 App`;
  if (pastPath) s += `，macOS 记得它原来在 ${pastPath.replace(HOME, '~')}`;
  s += `。文件最后改动于 ${d.getFullYear()} 年 ${d.getMonth() + 1} 月。`;
  if (kin.length) s += `同一家公司的 ${kin.join('、')} 还装着，它的文件不在这里。`;
  return s;
}

// May this path be moved to the Trash as a leftover of `id`? Only a direct
// child of a leftover root, named after exactly that id.
function isLeftoverTarget(resolved, id) {
  return LEFTOVER_ROOTS.includes(path.dirname(resolved)) && Boolean(id) && idOf(path.basename(resolved)) === id;
}

// ---------- reading this Mac ----------
function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 512 * 1024 * 1024 }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout)));
  });
}
async function list(dir) {
  try { return await fs.readdir(dir); } catch { return []; }
}
async function pool(items, n, fn) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

// Every bundle id on this Mac: apps Spotlight knows, plus the helpers and
// extensions inside them, games in Steam's library, and apps LaunchServices
// still finds on disk. Also the apps it remembers that are gone.
async function installedIds(index) {
  const ids = new Set(index.byId.keys());
  const steam = path.join(LIB, 'Application Support', 'Steam', 'steamapps', 'common');
  const roots = ['/Applications', path.join(HOME, 'Applications'), '/Library/Application Support', steam, '/Library/Input Methods', path.join(LIB, 'Input Methods')];
  const found = await run('find', [...roots, '-maxdepth', '9', '-path', '*/Contents/Info.plist', '-not', '-path', '*/node_modules/*']);
  const plists = found.split('\n').filter((p) => /\.(app|appex|xpc|bundle|prefPane|plugin)\/Contents\/Info\.plist$/.test(p));
  await pool(plists, 12, async (p) => {
    const id = (await run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', p])).trim().toLowerCase();
    if (/^[\w.-]+$/.test(id)) ids.add(id);
  });
  const past = new Map();
  for (const block of (await run(LSREGISTER, ['-dump'])).split(/\n-{20,}\n/)) {
    const p = (block.match(/^path:\s+(.+?)(?: \(0x[0-9a-f]+\))?$/m) || [])[1];
    const id = (block.match(/^identifier:\s+(\S+)/m) || [])[1];
    if (!p || !id || !p.endsWith('.app')) continue;
    try { await fs.access(p); ids.add(id.toLowerCase()); } catch { past.set(id.toLowerCase(), p); }
  }
  for (const id of ids) past.delete(id);
  return { ids, past };
}

// System background programs: label, their files, and whether one is running
async function systemPrograms() {
  const ps = await run('ps', ['-axo', 'comm=']);
  const byLabel = new Map();
  for (const dir of SYSTEM_DIRS) {
    for (const name of await list(dir)) {
      const label = name.replace(/\.plist$/i, '').toLowerCase();
      const d = byLabel.get(label) || { label, files: [], running: false };
      const full = path.join(dir, name);
      d.files.push(full);
      if (dir.endsWith('PrivilegedHelperTools') && ps.includes(full)) d.running = true;
      if (name.endsWith('.plist')) {
        const prog = (await run('plutil', ['-extract', 'ProgramArguments.0', 'raw', '-o', '-', full])).trim() ||
          (await run('plutil', ['-extract', 'Program', 'raw', '-o', '-', full])).trim();
        if (prog && ps.split('\n').some((l) => l.trim() === prog)) d.running = true;
      }
      byLabel.set(label, d);
    }
  }
  return [...byLabel.values()];
}

// sizeOf(path) → bytes
async function findLeftovers(index, sizeOf) {
  const [{ ids, past }, daemons] = await Promise.all([installedIds(index), systemPrograms()]);
  const entries = [];
  for (const root of LEFTOVER_ROOTS) {
    for (const name of await list(root)) {
      if (!idOf(name)) continue;
      const full = path.join(root, name);
      let st;
      try { st = await fs.lstat(full); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      entries.push({ full, name, mtimeMs: st.mtimeMs, bytes: 0 });
    }
  }
  // Measure only what is not owned by an installed app
  const candidates = entries.filter((e) => !isOwned(idOf(e.name), ids));
  await pool(candidates, 6, async (e) => { e.bytes = await sizeOf(e.full); });
  return judge({ entries: candidates, installed: ids, past, installedNames: new Set(index.byName.keys()),
    installedApps: new Map([...index.byId].map(([id, a]) => [id, a.name])), daemons });
}

// At cleaning time: is an app with this id installed again?
async function isInstalled(id) {
  if (!/^[\w.-]+$/.test(id)) return true; // can't ask → treat as installed
  return Boolean((await run('mdfind', [`kMDItemCFBundleIdentifier == '${id}'c`])).trim());
}

module.exports = { LEFTOVER_ROOTS, SYSTEM_DIRS, idOf, isOwned, judge, isLeftoverTarget, findLeftovers, isInstalled, systemPrograms };
