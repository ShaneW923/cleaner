// Local preview of the website: rebuilds site-dist/ whenever a page is
// requested, so edits to site/ or src/renderer/ show on reload.
// Usage: node scripts/serve-site.js [port]
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
// Load build-site.js afresh on every build, so edits to it apply without a restart
const builder = require.resolve('./build-site');
const { out } = require(builder);
function build() { delete require.cache[builder]; return require(builder).build(); }

const port = Number(process.argv[2]) || 4321;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json',
};

http.createServer((req, res) => {
  let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url.endsWith('/')) url += 'index.html';
  try {
    if (url.endsWith('.html')) build();
  } catch (e) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end(String(e.stack || e));
  }
  const file = path.join(out, path.normalize(url));
  if (!file.startsWith(out)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
}).listen(port, () => console.log(`http://localhost:${port}`));
