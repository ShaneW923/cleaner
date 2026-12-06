// Moving apps that belong to the administrator (App Store apps, apps
// installed by a .pkg) to the Trash. macOS shows its own password dialog;
// this app never sees the password. Only /Applications/*.app and its listed
// files are moved as root, and every path is single-quoted in the command.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { HOME } = require('./locations');

const TRASH = path.join(HOME, '.Trash');
const LABEL = /^[\w.-]+$/;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// The root command for these moves. items: [{ app, dest, extra: [[path, dest]], gui: [labels], system: [labels] }]
// For each app: stop launchd from restarting its programs, end every process
// running from inside it, move it to the Trash, and only if that worked, its extra files.
function rootCommand(items, uid) {
  const parts = [];
  for (const it of items) {
    for (const l of it.system.filter((x) => LABEL.test(x))) parts.push(`/bin/launchctl bootout system/${l} 2>/dev/null`);
    for (const l of it.gui.filter((x) => LABEL.test(x))) parts.push(`/bin/launchctl bootout gui/${uid}/${l} 2>/dev/null`);
    // Processes from inside the app, or from its helper in /Library/PrivilegedHelperTools
    const helpers = (it.extra || []).map(([p]) => p).filter((p) => path.dirname(p) === '/Library/PrivilegedHelperTools');
    const pattern = [`${q(it.app)}/*`, ...helpers.flatMap((h) => [q(h), `${q(h)}/*`])].join('|');
    parts.push(`/bin/ps -axo pid=,comm= | while read -r p c; do case "$c" in ${pattern}) /bin/kill -9 "$p";; esac; done`);
  }
  parts.push('/bin/sleep 0.5');
  for (const it of items) {
    const more = (it.extra || []).map(([p, d]) => `/bin/mv -n -- ${q(p)} ${q(d)}`);
    parts.push(`/bin/mv -n -- ${q(it.app)} ${q(it.dest)}` + (more.length ? ` && { ${more.join('; ')}; }` : ''));
  }
  return parts.join('; ') + '; true';
}

const clean = (p) => path.isAbsolute(p) && path.normalize(p) === p && !p.includes('\n');
// May this path be moved as root? Only an app directly in /Applications.
function isAdminTarget(p) {
  return clean(p) && path.dirname(p) === '/Applications' && /\.app$/.test(p);
}
// Files moved with it: its background programs in /Library, files the
// administrator wrote in ~/Library, its folder in /Users/Shared. One level deep only.
const EXTRA_DIRS = ['/Library/LaunchDaemons', '/Library/LaunchAgents', '/Library/PrivilegedHelperTools', '/Users/Shared',
  ...['Application Support', 'Preferences', 'Saved Application State', 'HTTPStorages', 'WebKit', 'Caches', 'Logs'].map((d) => path.join(HOME, 'Library', d))];
function isExtraTarget(p) {
  return clean(p) && EXTRA_DIRS.includes(path.dirname(p));
}

// Where each path goes in the Trash. exists(path) → bool. A name already in
// the Trash gets the time added, like Finder does.
async function trashPlan(paths, exists, now = new Date()) {
  const taken = new Set();
  const out = [];
  for (const p of paths) {
    const name = path.basename(p), m = name.match(/^(.+?)(\.(?:app|plist|bundle))?$/i), base = m[1], ext = m[2] || '';
    let dest = path.join(TRASH, name);
    if (taken.has(dest) || (await exists(dest))) {
      const t = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join('.');
      dest = path.join(TRASH, `${base} ${t}${ext}`);
      for (let n = 2; taken.has(dest) || (await exists(dest)); n++) dest = path.join(TRASH, `${base} ${t} ${n}${ext}`);
    }
    taken.add(dest);
    out.push([p, dest]);
  }
  return out;
}

const existsNow = async (p) => {
  try { await fs.lstat(p); return true; } catch (e) { return e.code !== 'ENOENT'; } // can't tell → treat as taken
};

// An AppleScript string literal
const asString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
// The applet's script: run the command as root, then write "ok" or the error to `out`.
function appletSource(cmd, out) {
  return [
    'try',
    `  do shell script ${asString(cmd)} with administrator privileges`,
    '  set r to "ok"',
    'on error m number n',
    '  set r to (n as text) & " " & m',
    'end try',
    `do shell script "/usr/bin/printf %s " & quoted form of r & " > " & quoted form of ${asString(out)}`,
  ].join('\n');
}

const exec = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, (e, _out, stderr) => resolve(e ? String(stderr || e.message).trim() : null));
});
// Runs cmd as root. macOS's password dialog names the app that asks, so the
// command runs from a small applet named Cleaner, made in a private temp
// folder and deleted afterwards. Returns null, or why it didn't run.
async function runAsAdmin(cmd) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cleaner-admin-'));
  try {
    const app = path.join(dir, 'Cleaner.app'), out = path.join(dir, 'result');
    const made = await exec('/usr/bin/osacompile', ['-o', app, '-e', appletSource(cmd, out)]);
    if (made) return made;
    const opened = await exec('/usr/bin/open', ['-W', '-n', app]);
    if (opened) return opened;
    const r = await fs.readFile(out, 'utf8').catch(() => '没有结果');
    return r === 'ok' ? null : r;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// Moves the apps, and their extra files, with one password prompt.
// items: [{ app, extra: [paths], gui, system }] (launchd labels from launchLabels).
// Returns Map path → null (moved) or a reason, for every app and extra file.
async function adminTrash(items) {
  const result = new Map();
  const ok = items.filter((it) => {
    if (!isAdminTarget(it.app)) result.set(it.app, '不在允许的位置');
    return isAdminTarget(it.app);
  });
  if (!ok.length) return result;
  for (const it of ok) for (const p of it.extra || []) if (!isExtraTarget(p)) result.set(p, '不在允许的位置');
  const extras = ok.map((it) => (it.extra || []).filter(isExtraTarget));
  const plan = await trashPlan([...ok.map((it) => it.app), ...extras.flat()], existsNow);
  const dest = new Map(plan);
  const cmd = rootCommand(ok.map((it, i) => ({ ...it, dest: dest.get(it.app), extra: extras[i].map((p) => [p, dest.get(p)]) })), process.getuid());
  const err = await runAsAdmin(cmd);
  for (const [p] of plan) {
    if (!(await existsNow(p))) result.set(p, null);
    else result.set(p, err ? (/-128|cancel/i.test(err) ? '你取消了输入密码' : '没能移走：' + err.trim()) : '没能移走');
  }
  return result;
}

module.exports = { adminTrash, rootCommand, appletSource, trashPlan, isAdminTarget, isExtraTarget, TRASH };
