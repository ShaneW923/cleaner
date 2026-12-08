const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs/promises');
const path = require('node:path');
const { idOf, isOwned, judge, isLeftoverTarget, LEFTOVER_ROOTS } = require('../src/leftovers');
const { clean } = require('../src/cleaner');
const { assertSafeCacheTarget } = require('../src/scanner');

const [SUPPORT, PREFS, , , , CACHES, LOGS] = LEFTOVER_ROOTS;
const OLD = Date.parse('2025-01-10');
const at = (root, name, bytes = 1e6, mtimeMs = OLD) => ({ full: path.join(root, name), name, bytes, mtimeMs });

test('only bundle-id names count, never macOS, SDKs, games or plain names', () => {
  assert.strictEqual(idOf('com.west2online.ClashX.plist'), 'com.west2online.clashx');
  assert.strictEqual(idOf('com.netease.uumac.savedState'), 'com.netease.uumac');
  for (const n of ['Google', 'Sid Meier\'s Civilization VI', 'com.apple.Safari', 'io.sentry', 'com.segment.storage.abc', 'unity.Dogleft.wenming', 'com.foo']) {
    assert.strictEqual(idOf(n), null, n);
  }
});

test('an installed app owns its own id, its helpers, and ids it extends', () => {
  const installed = new Set(['com.netease.uuremote', 'com.foo.app.helper']);
  assert.ok(isOwned('com.netease.uuremote.helper', installed));
  assert.ok(isOwned('com.foo.app', installed));        // the app whose helper is installed
  assert.ok(!isOwned('com.netease.uumac', installed)); // same vendor, other product
  assert.ok(!isOwned('com.foo.application', new Set(['com.foo.app'])));
});

test('leftovers group by id, need two places or a remembered app, and carry warnings', () => {
  const r = judge({
    entries: [
      at(SUPPORT, 'com.netease.uumac', 30e6), at(CACHES, 'com.netease.uumac', 3e6), at(LOGS, 'com.netease.uumac.log', 1e5),
      at(PREFS, 'com.launchdarkly.client.x.plist'), at(PREFS, 'org.chromium.Chromium.plist'),       // lone file: skipped
      at(SUPPORT, 'com.xigua.seppd'), at(PREFS, 'com.recent.tool.plist', 1, Date.now()), at(CACHES, 'com.recent.tool', 1, Date.now()),
      at(SUPPORT, 'com.moyuwan.chineseparents'), at(PREFS, 'com.moyuwan.chineseparents.plist'),
      at(SUPPORT, 'com.foo.app'), at(CACHES, 'com.foo.app'),
    ],
    installed: new Set(['com.foo.app']),
    past: new Map([['com.xigua.seppd', '/Users/me/.Trash/西瓜加速 16.31.44.app'], ['com.moyuwan.chineseparents', '/Users/me/Library/Application Support/Steam/steamapps/common/ChineseParent/ChineseParent.app']]),
    installedNames: new Set(['西瓜加速']),
    installedApps: new Map([['com.netease.uuremote', 'UURemote']]),
    daemons: [{ label: 'com.netease.uumac.helper', files: ['/Library/LaunchDaemons/com.netease.uumac.helper.plist'], running: true }],
  });
  assert.deepStrictEqual(r.map((g) => g.id), ['com.netease.uumac', 'com.xigua.seppd', 'com.recent.tool']);
  assert.deepStrictEqual(r[0].tags, ['leftover', 'daemonOn']);
  assert.strictEqual(r[0].bytes, 33e6);
  assert.strictEqual(r[0].name, 'uumac（netease）');
  assert.strictEqual(r[0].evidence, '找不到编号为 com.netease.uumac 的 App。文件最后改动于 2025 年 1 月。同一家公司的 UURemote 还装着，它的文件不在这里。');
  assert.match(r[1].evidence, /macOS 记得它原来在 \/Users\/me\/\.Trash\/西瓜加速 16\.31\.44\.app/);
  assert.deepStrictEqual(r[0].daemons, ['/Library/LaunchDaemons/com.netease.uumac.helper.plist']);
  assert.strictEqual(r[1].name, '西瓜加速');
  assert.deepStrictEqual(r[1].tags, ['leftover', 'samename']);
  assert.deepStrictEqual(r[2].tags, ['leftover', 'recent']);
});

test('a leftover may only be trashed from its own folders in ~/Library', async () => {
  assert.ok(isLeftoverTarget(path.join(SUPPORT, 'com.netease.uumac'), 'com.netease.uumac'));
  assert.ok(isLeftoverTarget(path.join(PREFS, 'com.netease.uumac.plist'), 'com.netease.uumac'));
  assert.ok(!isLeftoverTarget(path.join(SUPPORT, 'com.netease.uuremote'), 'com.netease.uumac'));
  assert.ok(!isLeftoverTarget(path.join(SUPPORT, 'com.netease.uumac', 'x'), 'com.netease.uumac'));
  assert.ok(!isLeftoverTarget(SUPPORT, 'com.netease.uumac'));
  await assert.rejects(assertSafeCacheTarget(path.join(SUPPORT, 'Steam'), 'com.netease.uumac'), /位置不允许/);
});

test('a leftover is trashed, never deleted, and skipped once its app is back', async () => {
  const dir = path.join(CACHES, `com.cleaner-test.gone${process.pid}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    const trashed = [], removed = [];
    const deps = (back) => ({ protect: { ok: true, ids: [] }, runningApps: async () => new Set(), isInstalled: async () => back,
      sizeOf: async () => 1e6, trash: async (p) => trashed.push(p), remove: async (p) => removed.push(p) });
    const it = { path: dir, groupKey: 'leftover:x', bytes: 1e6, level: 'leftover', leftoverId: `com.cleaner-test.gone${process.pid}` };
    const [skip] = await clean([it], deps(true));
    assert.strictEqual(skip.action, 'skipped');
    const [ok] = await clean([it], deps(false));
    assert.strictEqual(ok.action, 'trashed');
    assert.deepStrictEqual([trashed, removed], [[dir], []]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
