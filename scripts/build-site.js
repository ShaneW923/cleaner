// Assemble site/ and the real src/renderer interface into site-dist/.
// Demo-only initialization is applied to the output; app sources stay unchanged.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'site-dist');

// Fail visibly if the renderer changes instead of silently losing demo behavior.
function replaceOnce(source, anchor, replacement, file) {
  if (source.split(anchor).length !== 2) throw new Error(`${file}: 演示初始化位置已变化：${anchor}`);
  return source.replace(anchor, replacement);
}

function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'site'), out, { recursive: true, filter: (src) => !src.includes(`${path.sep}site${path.sep}demo`) });
  const app = path.join(out, 'app');
  fs.cpSync(path.join(root, 'src', 'renderer'), app, { recursive: true });
  fs.copyFileSync(path.join(root, 'site', 'demo', 'demo-api.js'), path.join(app, 'demo-api.js'));
  fs.copyFileSync(path.join(root, 'site', 'demo', 'demo.css'), path.join(app, 'demo.css'));
  fs.cpSync(path.join(root, 'site', 'demo', 'icons'), path.join(app, 'icons'), { recursive: true });

  const appStyle = path.join(app, 'style.css');
  let style = fs.readFileSync(appStyle, 'utf8');
  style = replaceOnce(style, '@font-face { font-family: "StarSweep Serif"; src: url("file:///System/Library/Fonts/NewYork.ttf"); font-style: normal; font-weight: 1 1000; font-display: swap; }', '', 'style.css');
  style = replaceOnce(style, '--serif: "StarSweep Serif", "Songti SC", serif;', '--serif: ui-serif, "Newsreader", "Songti SC", serif;', 'style.css');
  fs.writeFileSync(appStyle, style);

  // Illustrations follow the App's semantic colours, including future theme changes.
  const tokens = ['accent', 'accent-ink', 'control', 'control-fill', 'control-ink'];
  const declarations = tokens.map((token) => {
    const value = style.match(new RegExp(`--${token}:\\s*([^;]+);`));
    if (!value) throw new Error(`style.css: 缺少 App 配色变量 --${token}`);
    return `  --app-${token}: ${value[1].trim()};`;
  });
  fs.writeFileSync(path.join(out, 'app-theme.css'),
    `/* Generated from the App's colour variables; edit src/renderer/style.css. */\n:root {\n${declarations.join('\n')}\n}\n`);

  const page = path.join(app, 'index.html');
  const first = '<script src="stones.js"></script>';
  let html = replaceOnce(fs.readFileSync(page, 'utf8'), first,
    `<script src="demo-api.js"></script>\n  ${first}`, 'index.html');
  html = replaceOnce(html, '<html lang="en">', '<html lang="en" class="demo-booting">', 'index.html');
  html = replaceOnce(html, '<link rel="stylesheet" href="style.css">',
    '<link rel="stylesheet" href="style.css">\n  <link rel="stylesheet" href="demo.css">', 'index.html');
  html = replaceOnce(html, "font-src 'self' file:", "font-src 'self'", 'index.html');
  html = replaceOnce(html, '<link rel="stylesheet" href="demo.css">', '<link rel="stylesheet" href="demo.css">\n  <link rel="stylesheet" href="../fonts/fonts.css">', 'index.html');
  fs.writeFileSync(page, html);

  // Seed cache results before renderAll() runs for the first time: no scan,
  // moon or progress frame can be painted while the page is starting up.
  const renderer = path.join(app, 'renderer.js');
  const ready = `Object.assign(state, { scanned: true, disk: window.cleaner.demoInitial.disk });
$('scanBtn').textContent = '重新扫描';
renderAll();
// Protect list:`;
  fs.writeFileSync(renderer, replaceOnce(fs.readFileSync(renderer, 'utf8'),
    'renderAll();\n// Protect list:', ready, 'renderer.js'));

  // Both app and leftover rows are ready before the visitor switches tabs.
  // Keep the renderer's load() intact for subsequent manual refreshes.
  const apps = path.join(app, 'apps.js');
  const initialApps = `  ui.apps = window.cleaner.demoInitial.apps;
  ui.gone = window.cleaner.demoInitial.leftovers.map(asApp);
  for (const a of [...ui.apps, ...ui.gone]) {
    ui.ticks.set(a.path, new Set(a.files.filter((f) => f.on).map((f) => f.path)));
  }
  render();
  document.documentElement.classList.remove('demo-booting');
  $('appSearch').oninput = render;`;
  fs.writeFileSync(apps, replaceOnce(fs.readFileSync(apps, 'utf8'),
    "  $('appSearch').oninput = render;", initialApps, 'apps.js'));

  // One script instead of five loaded one after another: on a slow connection each
  // extra round trip kept the demo blank for longer. Same order, same global scope.
  const scripts = ['demo-api.js', 'stones.js', 'sky.js', 'renderer.js', 'apps.js'];
  fs.writeFileSync(path.join(app, 'demo.js'),
    scripts.map((f) => `// ${f}\n${fs.readFileSync(path.join(app, f), 'utf8')}`).join('\n;\n'));
  html = fs.readFileSync(page, 'utf8');
  for (const f of scripts) html = replaceOnce(html, `<script src="${f}"></script>`, f === 'apps.js' ? '<script src="demo.js"></script>' : '', 'index.html');
  fs.writeFileSync(page, html);
  for (const f of scripts) fs.rmSync(path.join(app, f));
  return out;
}

if (require.main === module) console.log('built', path.relative(root, build()));
module.exports = { build, out };
