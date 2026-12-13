// Fake backend for the see-through window test: nothing on disk is read or removed.
// Cache rows come from prototypes/data.js (local, not committed); apps and leftovers are made up.
const { contextBridge } = require('electron');
const fs = require('node:fs'), path = require('node:path');
let onItem, onProgress, free = 143e9;
let data = [];
try { data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data.js'), 'utf8').replace(/^[^[]*/, '').replace(/;\s*$/, '')); } catch {}
const items = data.map((d, i) => ({ groupKey: 'k' + i, id: 'k' + i, path: '/Users/me/Library/Caches/' + d.name + i, folder: d.name, displayName: d.name,
  bytes: d.bytes, level: d.level, tags: [d.type], reason: '测试数据', icon: null, appRunning: false }));
const L = '/Users/me/Library/';
// --slow: the scan and the app list take a while, to see the waiting states
const slow = process.argv.includes('--slow'), nap = (ms) => new Promise((r) => setTimeout(r, slow ? ms : 0));
contextBridge.exposeInMainWorld('cleaner', {
  startScan: async () => { for (const [i, it] of items.entries()) { onItem(it); onProgress({ done: i, total: items.length, current: it.folder }); await nap(80); } return { ok: true }; },
  cancelScan() {}, reveal() {},
  clean: async (keys) => { const results = items.filter((i) => keys.includes(i.groupKey)).map((i) => ({ groupKey: i.groupKey, path: i.path, bytes: i.bytes, action: i.level === 'recommend' ? 'deleted' : 'trashed' })); return { results, disk: { free, total: 494e9 }, freedMeasured: 0 }; },
  diskSpace: async () => ({ free, total: 494e9 }),
  loadProtected: async () => ({ ok: true, ids: [] }), saveProtected: async () => {},
  listApps: async () => {
    await nap(3000);
    const f = (kind, p, bytes, on = true) => ({ kind, path: L + p, bytes, on });
    const A = (name, o) => ({ path: '/Applications/' + name + '.app', name, usedDays: 3, icon: null, files: [], sandbox: null, running: false, ...o });
    return [
      A('Claude', { appBytes: 0.70e9, usedDays: 0, files: [f('数据', 'Application Support/Claude', 14.6e9), f('缓存', 'Caches/com.anthropic.claudefordesktop', 0.2e6), f('设置', 'Preferences/com.anthropic.claudefordesktop.plist', 4e3)] }),
      A('Arc', { appBytes: 0.93e9, usedDays: 2, files: [f('浏览器资料', 'Application Support/Arc', 8.1e9, false), f('缓存', 'Caches/company.thebrowser.Browser', 0.4e6)] }),
      A('Lark', { appBytes: 1.84e9, running: true, usedDays: 0 }),
      A('Steam', { appBytes: 11e6, usedDays: 55, files: [f('游戏库', 'Application Support/Steam', 73.6e9, false)] }),
      A('Keynote', { appBytes: 0.62e9, usedDays: 200 }),
      A('夸克网盘', { appBytes: 0.4e9, usedDays: null, files: [f('缓存', 'Caches/com.alibaba.quark.clouddrive', 82e3), f('设置', 'Preferences/com.alibaba.quark.clouddrive.plist', 4e3)] }),
    ];
  },
  listLeftovers: async () => (await nap(6000), [
    { id: 'notion.id', name: 'Notion', bytes: 353e6, mtimeMs: Date.now() - 140 * 864e5, tags: [], daemons: [], files: [
      { path: L + 'Application Support/notion.id', bytes: 312e6, kind: '数据' }, { path: L + 'Caches/notion.id', bytes: 41e6, kind: '缓存' }] },
  ]),
  trashLeftovers: async () => ({ results: [] }),
  runningApps: async () => ['/Applications/Lark.app'],
  uninstall: async () => ({ results: [] }),
  onItem: (f) => { onItem = f; }, onProgress: (f) => { onProgress = f; },
});
