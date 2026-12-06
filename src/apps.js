// Index of installed apps, built from Spotlight, so cache folders can be
// matched back to the app that owns them.
const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs/promises');

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      resolve(err && !stdout ? '' : stdout);
    });
  });
}

// Returns {
//   byId:      Map<bundleId, app>          "com.openai.codex"
//   byName:    Map<app name, app>          "chatgpt"
//   byLastSeg: Map<last bundle id part, app>  "codex" (from com.openai.codex)
// } — all keys lowercase.
async function buildAppIndex() {
  const out = await run('mdfind', ["kMDItemContentType == 'com.apple.application-bundle'"]);
  const paths = out.split('\n').filter(Boolean);
  const byId = new Map();
  const byName = new Map();
  const byLastSeg = new Map();

  for (let i = 0; i < paths.length; i += 200) {
    const chunk = paths.slice(i, i + 200);
    const ids = (await run('mdls', ['-raw', '-name', 'kMDItemCFBundleIdentifier', ...chunk])).split('\0');
    chunk.forEach((appPath, j) => {
      const name = path.basename(appPath, '.app');
      const id = ids[j] && ids[j] !== '(null)' ? ids[j] : null;
      addApp({ byId, byName, byLastSeg }, { path: appPath, name, bundleId: id });
    });
  }
  return { byId, byName, byLastSeg };
}

function addApp(index, info) {
  const id = info.bundleId && info.bundleId.toLowerCase();
  if (id && !index.byId.has(id)) index.byId.set(id, info);
  const name = info.name.toLowerCase();
  if (!index.byName.has(name)) index.byName.set(name, info);
  if (id && id.split('.').length >= 3) {
    const last = id.split('.').pop();
    if (!index.byLastSeg.has(last)) index.byLastSeg.set(last, info);
  }
}

// Match a ~/Library/Caches folder name to an installed app, or null.
function matchApp(folderName, index) {
  const lower = folderName.toLowerCase();

  // Bundle-id style: "com.foo.bar.ShipIt" → com.foo.bar.ShipIt, then com.foo.bar.
  // Never shortens below three parts, so "com.foo" can't match every foo app.
  if (lower.includes('.')) {
    const parts = lower.split('.');
    for (let n = parts.length; n >= Math.min(3, parts.length); n--) {
      const hit = index.byId.get(parts.slice(0, n).join('.'));
      if (hit) return hit;
    }
    return null;
  }

  // Plain names
  const exact = index.byName.get(lower);
  if (exact) return exact;
  // "Codex" → the app whose bundle id ends in ".codex" (ChatGPT.app is com.openai.codex)
  const bySeg = index.byLastSeg && index.byLastSeg.get(lower);
  if (bySeg) return bySeg;
  for (const [name, info] of index.byName) {
    // Vendor-named folder: "Google" → "Google Chrome"
    if (name.startsWith(lower + ' ')) return info;
    // App name + a new capitalised word: "LarkShell" → "Lark", but not
    // "Homebrew" → "Home". Short names skipped to avoid accidents.
    if (name.length >= 4 && lower.startsWith(name) && /[A-Z0-9_-]/.test(folderName[name.length])) return info;
  }
  return null;
}

// Paths of .app bundles that currently have a running process, or null if
// the process table couldn't be read — callers must treat null as "maybe
// running" (an unreadable table is never read as idle).
function runningAppPaths() {
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'comm='], { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      resolve(err || !stdout ? null : parseRunning(stdout));
    });
  });
}

function parseRunning(out) {
  const running = new Set();
  for (const line of out.split('\n')) {
    const m = line.match(/^(.*?\.app)\/Contents\//);
    if (m) running.add(m[1]);
  }
  return running;
}

// Processes running from inside an app: [{ pid, uid }]
function appProcesses(appPath) {
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'pid=,uid=,comm='], { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const out = [];
      for (const line of stdout.split('\n')) {
        const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
        if (m && m[3].startsWith(appPath + '/')) out.push({ pid: Number(m[1]), uid: Number(m[2]) });
      }
      resolve(out);
    });
  });
}

// launchd jobs that start programs inside an app and would start them again
// if they were simply killed (KeepAlive). { gui: [labels], system: [labels] }
//   gui: the user's own session (from /Library/LaunchAgents, ~/Library/LaunchAgents,
//        the app's Contents/Library/LaunchAgents, or running now from inside the app)
//   system: from /Library/LaunchDaemons or the app's Contents/Library/LaunchDaemons
const LABEL = /^[\w.-]+$/;
async function launchLabels(appPath) {
  const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (e, out) => resolve(e ? '' : String(out))));
  const inside = (p) => p.startsWith(appPath + '/');
  const fromDir = async (dir, inBundle) => {
    let names = [];
    try { names = await fs.readdir(dir); } catch {}
    const out = [];
    for (const n of names.filter((x) => x.endsWith('.plist'))) {
      const f = path.join(dir, n);
      const get = async (k) => (await run('plutil', ['-extract', k, 'raw', '-o', '-', f])).trim();
      const label = await get('Label');
      const prog = (await get('Program')) || (await get('ProgramArguments.0'));
      if (LABEL.test(label) && (inBundle || inside(prog))) out.push(label);
    }
    return out;
  };
  const home = require('node:os').homedir();
  const gui = [
    ...(await fromDir('/Library/LaunchAgents')), ...(await fromDir(path.join(home, 'Library', 'LaunchAgents'))),
    ...(await fromDir(path.join(appPath, 'Contents', 'Library', 'LaunchAgents'), true)),
  ];
  const pids = new Set(((await appProcesses(appPath)) || []).map((p) => String(p.pid)));
  for (const line of (await run('launchctl', ['list'])).split('\n')) {
    const [pid, , label] = line.split('\t');
    if (pids.has(pid) && LABEL.test(label || '')) gui.push(label);
  }
  const system = [...(await fromDir('/Library/LaunchDaemons')), ...(await fromDir(path.join(appPath, 'Contents', 'Library', 'LaunchDaemons'), true))];
  return { gui: [...new Set(gui)], system: [...new Set(system)] };
}

// Quits the user's own processes of an app: first tells launchd to stop
// restarting them, then asks them to stop, then forces them after a few
// seconds. Returns how many are still running.
async function quitProcesses(appPath, wait = 5000) {
  const mine = async () => ((await appProcesses(appPath)) || [{ pid: 0 }]).filter((p) => p.uid === process.getuid());
  const signal = (list, sig) => { for (const p of list) { try { process.kill(p.pid, sig); } catch {} } };
  for (const label of (await launchLabels(appPath)).gui) {
    await new Promise((r) => execFile('launchctl', ['bootout', `gui/${process.getuid()}/${label}`], () => r()));
  }
  signal(await mine(), 'SIGTERM');
  for (let t = 0; t < wait; t += 250) {
    await new Promise((r) => setTimeout(r, 250));
    if (!(await mine()).length) return 0;
  }
  signal(await mine(), 'SIGKILL');
  await new Promise((r) => setTimeout(r, 500));
  return (await mine()).length;
}

module.exports = { buildAppIndex, matchApp, addApp, runningAppPaths, parseRunning, appProcesses, launchLabels, quitProcesses };
