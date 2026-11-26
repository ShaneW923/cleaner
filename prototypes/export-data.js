// Writes prototypes/data.js from a real scan of this Mac, for the visual
// prototypes. data.js holds app names from your machine, so it's gitignored.
//   node prototypes/export-data.js
const fs = require('node:fs');
const path = require('node:path');
const { scanCaches } = require('../src/scanner');

const rows = new Map();
scanCaches({
  onItem: (i) => {
    if (!i.bytes) return;
    const r = rows.get(i.groupKey);
    if (r) r.bytes += i.bytes;
    else rows.set(i.groupKey, { name: i.displayName || i.folder, bytes: i.bytes, type: i.type, level: i.level });
  },
  onProgress: () => {},
}).done.then(() => {
  const list = [...rows.values()].sort((a, b) => b.bytes - a.bytes);
  fs.writeFileSync(path.join(__dirname, 'data.js'), `window.PROTO_DATA = ${JSON.stringify(list, null, 1)};\n`);
  console.log(`wrote ${list.length} rows, ${(list.reduce((s, r) => s + r.bytes, 0) / 1e9).toFixed(1)} GB`);
});
