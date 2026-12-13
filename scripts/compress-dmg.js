// Recompress every dmg in dist/ with LZMA (ULMO, macOS 10.15+): about a
// quarter smaller than the ULFO that electron-builder can write itself.
// Then fix each dmg's size and sha512 in latest-mac.yml, and drop its now
// stale .blockmap (the updater uses the zip, not the dmg).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const { build: { productName } } = require('../package.json');
const dist = path.join(__dirname, '..', 'dist');
const yml = path.join(dist, 'latest-mac.yml');
let manifest = fs.existsSync(yml) ? fs.readFileSync(yml, 'utf8') : null;

for (const name of fs.readdirSync(dist).filter((f) => f.startsWith(`${productName}-`) && f.endsWith('.dmg'))) {
  const file = path.join(dist, name);
  const tmp = path.join(dist, `${name}.ulmo.dmg`);
  const before = fs.statSync(file).size;
  fs.rmSync(tmp, { force: true });
  execFileSync('hdiutil', ['convert', file, '-format', 'ULMO', '-o', tmp], { stdio: 'ignore' });
  fs.renameSync(tmp, file);
  fs.rmSync(`${file}.blockmap`, { force: true });

  const size = fs.statSync(file).size;
  const sha512 = crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
  if (manifest) {
    const entry = new RegExp(`(- url: ${name.replace(/[.]/g, '\\.')}\\n\\s+sha512: )\\S+(\\n\\s+size: )\\d+`);
    if (!entry.test(manifest)) throw new Error(`${name} 不在 latest-mac.yml 里`);
    manifest = manifest.replace(entry, `$1${sha512}$2${size}`);
  }
  console.log(`${name}: ${(before / 1e6).toFixed(0)} MB → ${(size / 1e6).toFixed(0)} MB`);
}

if (manifest) fs.writeFileSync(yml, manifest);
