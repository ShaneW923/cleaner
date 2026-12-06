const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ownedBy, kindOf, isUninstallTarget, uninstallApps } = require('../src/uninstall');
const { trashPlan, isAdminTarget, TRASH } = require('../src/admin');
const { LEFTOVER_ROOTS } = require('../src/leftovers');

const [SUPPORT, PREFS, , , , CACHES] = LEFTOVER_ROOTS;
const APP = '/Applications/Fake Cleaner Test.app';
const OWN = path.join(CACHES, 'com.cleanertest.fake');
const DATA = path.join(SUPPORT, 'FakeCleanerTest');
const detail = (over = {}) => ({
  path: APP, name: 'Fake', id: 'com.cleanertest.fake', appBytes: 5e6,
  files: [{ path: OWN, bytes: 1e6, data: false, on: true }, { path: DATA, bytes: 9e6, data: true, on: true }],
  sandbox: null, daemons: [], ...over,
});
const deps = (over = {}) => ({
  runningApps: async () => new Set(), bundleId: async () => 'com.cleanertest.fake', blockedReason: async () => null, adminReason: async () => null,
  processes: async () => [], quit: async () => 0, launchLabels: async () => ({ gui: [], system: [] }),
  trash: async () => { throw new Error('should not trash'); },
  adminTrash: async () => { throw new Error('should not ask for the password'); }, ...over,
});

test('files under the bundle id belong to the app, not to a longer installed id', () => {
  const others = new Set(['com.foo.app', 'com.foo.app.pro']);
  assert.ok(ownedBy('com.foo.app.plist', 'com.foo.app', others));
  assert.ok(ownedBy('com.foo.app.helper', 'com.foo.app', others));
  assert.ok(!ownedBy('com.foo.app.pro.plist', 'com.foo.app', others));
  assert.ok(!ownedBy('com.foo.application', 'com.foo.app', others));
  assert.ok(!ownedBy('Foo', 'com.foo.app', others));
});

test('each file gets a plain kind; a browser profile is named as such', () => {
  assert.strictEqual(kindOf(path.join(CACHES, 'com.figma.Desktop.ShipIt'), false), '缓存');
  assert.strictEqual(kindOf(path.join(PREFS, 'com.figma.Desktop.plist'), false), '设置');
  assert.strictEqual(kindOf(path.join(SUPPORT, 'com.figma.Desktop'), false), '数据');
  assert.strictEqual(kindOf(path.join(SUPPORT, 'Arc'), true, true), '浏览器资料');
  assert.strictEqual(kindOf(path.join(SUPPORT, 'Claude'), true, false), '数据');
});

test('only the app, its listed files and plain Application Support folders may go', () => {
  const d = detail();
  assert.ok(isUninstallTarget(APP, d));
  assert.ok(isUninstallTarget(OWN, d));
  assert.ok(isUninstallTarget(DATA, d));
  assert.ok(!isUninstallTarget(path.join(CACHES, 'com.other.app'), d));
  assert.ok(!isUninstallTarget(path.join(PREFS, '..', '..', 'Documents'), d));
  assert.ok(!isUninstallTarget('/Users/x/Desktop/Fake.app', detail({ path: '/Users/x/Desktop/Fake.app' })));
  const odd = detail({ files: [{ path: path.join(CACHES, 'com.other.app'), bytes: 1, data: false }] });
  assert.ok(!isUninstallTarget(odd.files[0].path, odd));
});

test('nothing moves if the app runs, changed, is blocked, or running state is unknown', async () => {
  const job = () => [{ detail: detail(), files: new Set([OWN, DATA]) }];
  const none = (r) => r.length === 3 && r.every((x) => x.action === 'skipped');
  assert.ok(none(await uninstallApps(job(), deps({ runningApps: async () => null }))));
  assert.ok(none(await uninstallApps(job(), deps({ bundleId: async () => 'com.other' }))));
  assert.ok(none(await uninstallApps(job(), deps({ blockedReason: async () => 'no' }))));
  // The fake app isn't on disk: skipped before anything is trashed or a password asked
  assert.ok(none(await uninstallApps(job(), deps({ adminReason: async () => 'App Store 装的' }))));
});

test('only apps directly in /Applications may be moved as root', () => {
  assert.ok(isAdminTarget('/Applications/WeChat.app'));
  assert.ok(isAdminTarget("/Applications/It's \"odd\".app"));
  for (const p of ['/Applications/Foo', '/Applications/Sub/Foo.app', '/Applications/../etc.app', '/System/Applications/Mail.app', 'Applications/Foo.app', '/Applications/a\nb.app']) {
    assert.ok(!isAdminTarget(p), p);
  }
});

test('a name already in the Trash gets the time added', async () => {
  const taken = new Set([path.join(TRASH, 'WeChat.app')]);
  const plan = await trashPlan(['/Applications/WeChat.app', '/Applications/QQ.app'], async (p) => taken.has(p), new Date(2026, 0, 1, 9, 5, 7));
  assert.deepStrictEqual(plan, [['/Applications/WeChat.app', path.join(TRASH, 'WeChat 09.05.07.app')], ['/Applications/QQ.app', path.join(TRASH, 'QQ.app')]]);
});

test('the app goes first; its ticked files follow only if it went; an admin app outside /Applications is refused', async () => {
  const home = require('node:os').homedir();
  const app = path.join(home, 'Applications', 'Fake Cleaner Test.app');
  await fs.mkdir(app, { recursive: true });
  await fs.writeFile(OWN, 'x');
  try {
    const d = detail({ path: app });
    const moved = [];
    const ok = await uninstallApps([{ detail: d, files: new Set([OWN]) }], deps({ trash: async (p) => { moved.push(p); } }));
    assert.deepStrictEqual(moved, [app, OWN]); // the unticked data folder stays
    assert.ok(ok.every((r) => r.action === 'trashed'));

    const failed = await uninstallApps([{ detail: d, files: new Set([OWN]) }], deps({ trash: async () => { throw new Error('nope'); } }));
    assert.deepStrictEqual(failed.map((r) => r.action), ['failed', 'skipped']);

    const admin = await uninstallApps([{ detail: d, files: new Set([OWN]) }], deps({ adminReason: async () => '属于系统管理员' }));
    assert.ok(admin.every((r) => r.action === 'skipped' && r.reason === '不在允许的位置'));
  } finally {
    await fs.rm(app, { recursive: true, force: true });
    await fs.rm(OWN, { force: true });
  }
});

test('a running app is quit first; one that won\'t quit outside /Applications stays', async () => {
  const home = require('node:os').homedir();
  const app = path.join(home, 'Applications', 'Fake Cleaner Test.app');
  await fs.mkdir(app, { recursive: true });
  try {
    const d = detail({ path: app });
    const job = () => [{ detail: d, files: new Set() }];
    const steps = [];
    const running = { runningApps: async () => new Set([app]) };
    const ok = await uninstallApps(job(), deps({ ...running, processes: async () => [{ pid: 9, uid: process.getuid() }],
      quit: async (p) => { steps.push('quit ' + p); return 0; }, trash: async (p) => { steps.push('trash ' + p); } }));
    assert.deepStrictEqual(steps, ['quit ' + app, 'trash ' + app]);
    assert.strictEqual(ok[0].action, 'trashed');

    // Won't quit, or part of it runs as the administrator: only the password step could stop it,
    // and that step only works in /Applications
    const stuck = await uninstallApps(job(), deps({ ...running, processes: async () => [{ pid: 9, uid: process.getuid() }], quit: async () => 1 }));
    assert.strictEqual(stuck[0].action, 'skipped');
    assert.match(stuck[0].reason, /没能退出/);
    const root = await uninstallApps(job(), deps({ ...running, processes: async () => [{ pid: 9, uid: 0 }] }));
    assert.match(root[0].reason, /没能退出/);
  } finally {
    await fs.rm(app, { recursive: true, force: true });
  }
});

test('the password step stops restarts, ends the app\'s processes, then moves it; odd labels are dropped', () => {
  const { rootCommand } = require('../src/admin');
  const cmd = rootCommand([{ app: "/Applications/It's UU.app", dest: path.join(TRASH, 'UU.app'), gui: ['com.uu.agent', 'x; rm -rf /'], system: ['com.uu.daemon'] }], 501);
  const order = ['bootout system/com.uu.daemon', 'bootout gui/501/com.uu.agent', 'kill -9', '/bin/mv -n --'].map((s) => cmd.indexOf(s));
  assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), cmd);
  assert.ok(!cmd.includes('rm -rf'));
  assert.ok(cmd.includes("'/Applications/It'\\''s UU.app'/*)"));
});

test('background programs and the administrator\'s files go in the password step, after the app', async () => {
  const { rootCommand, isExtraTarget } = require('../src/admin');
  const cmd = rootCommand([{ app: '/Applications/UU.app', dest: path.join(TRASH, 'UU.app'), gui: [], system: [],
    extra: [['/Library/LaunchDaemons/com.uu.daemon.plist', path.join(TRASH, 'com.uu.daemon.plist')]] }], 501);
  assert.match(cmd, /mv -n -- '\/Applications\/UU.app' '[^']+' && \{ \/bin\/mv -n -- '\/Library\/LaunchDaemons\/com.uu.daemon.plist'/);
  assert.ok(isExtraTarget('/Library/LaunchAgents/com.uu.agent.plist'));
  assert.ok(isExtraTarget('/Users/Shared/UURemote'));
  for (const p of ['/Library/LaunchDaemons', '/Library/LaunchDaemons/a/b.plist', '/etc/hosts', '/Users/Shared/../../etc', '/System/Library/LaunchDaemons/x.plist']) {
    assert.ok(!isExtraTarget(p), p);
  }
  const d = detail({ files: [{ path: '/Library/LaunchDaemons/com.cleanertest.fake.daemon.plist', bytes: 1, root: true },
    { path: '/Library/LaunchDaemons/com.other.daemon.plist', bytes: 1, root: true }, { path: '/Users/Shared/FakeCleanerTest', bytes: 1, data: true }] });
  assert.ok(isUninstallTarget(d.files[0].path, d));
  assert.ok(!isUninstallTarget(d.files[1].path, d));
  assert.ok(isUninstallTarget(d.files[2].path, d));
});

test('a name in the Trash keeps its extension when the time is added', async () => {
  const taken = new Set([path.join(TRASH, 'a.plist'), path.join(TRASH, 'Logs')]);
  const plan = await trashPlan(['/Library/LaunchDaemons/a.plist', '/x/Logs'], async (p) => taken.has(p), new Date(2026, 0, 1, 9, 5, 7));
  assert.deepStrictEqual(plan.map(([, d]) => path.basename(d)), ['a 09.05.07.plist', 'Logs 09.05.07']);
});

test('parts of macOS stay; Apple apps sold on the App Store may go', async () => {
  const { blockedReason } = require('../src/uninstall');
  assert.ok(await blockedReason('/Applications/Safari.app', 'com.apple.Safari'));
  assert.ok(await blockedReason('/x.app', ''));
  for (const id of ['com.apple.iWork.Keynote', 'com.apple.iMovie', 'com.apple.dt.Xcode', 'com.apple.garageband10', 'com.apple.FinalCut']) {
    assert.strictEqual(await blockedReason('/Applications/x.app', id), null, id);
  }
  assert.ok(await blockedReason('/Applications/x.app', 'com.apple.iMovieTrailers'));
  assert.strictEqual(await blockedReason('/Applications/x.app', 'com.foo.app'), null);
});

test('the password applet quotes the command for AppleScript and reports to its own file', () => {
  const { appletSource } = require('../src/admin');
  const src = appletSource(`/bin/echo 'a' "b\\c"`, '/tmp/x "y"/result');
  assert.ok(src.includes(`do shell script "/bin/echo 'a' \\"b\\\\c\\"" with administrator privileges`));
  assert.ok(src.includes(`quoted form of "/tmp/x \\"y\\"/result"`));
  assert.strictEqual(src.split('\n').length, 7);
});
