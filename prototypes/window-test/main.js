// See-through window test. Opens the real page (src/renderer) on fake data in a window
// that lets the desktop show through (macOS "under-window" vibrancy), with a small panel
// to compare how the cache map could look on it: 现在 / A glass stones / B darker / C solid map.
// Run: npx electron prototypes/window-test/main.js
const { app, BrowserWindow, nativeTheme } = require('electron');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');

const PANEL_CSS = `
  :root { --wt-a: .3; }
  html, body { background: rgba(9, 8, 5, var(--wt-a)) !important; }

  /* A — stones are glass too; only 推荐清理 stays solid moonlight yellow */
  body.wt-A .stone path.body { transform-box: fill-box; transform-origin: center; transform: scale(.975); }
  body.wt-A .stone.recommend:not(.selected) path.body { stroke: none; }
  body.wt-A .stone.ok path.body { fill: rgb(255 246 220 / .09); stroke: rgb(255 255 255 / .26); stroke-width: 1; }
  body.wt-A .stone.keep path.body { fill: rgb(255 246 220 / .035); stroke: rgb(255 255 255 / .14); stroke-width: 1; }
  body.wt-A .stone.selected path.body { fill: rgb(255 226 125 / .06); stroke: var(--accent); stroke-width: 1.3; }
  body.wt-A .stone.keep text { fill: #d9d2bd; }
  body.wt-A .free-area text, body.wt-A .gone text { stroke: rgb(9 8 5 / .18); stroke-width: 5px; }
  body.wt-A .primary:disabled { opacity: 1; background: rgb(255 255 255 / .08); color: #fffbea66; }

  /* A2 — as A, but 可以清理 stones have no edge; a little more fill so they still read */
  body.wt-A2 .stone path.body { transform-box: fill-box; transform-origin: center; transform: scale(.975); }
  body.wt-A2 .stone.recommend:not(.selected) path.body { stroke: none; }
  body.wt-A2 .stone.ok path.body { fill: rgb(255 246 220 / .12); stroke: none; }
  body.wt-A2 .stone.keep path.body { fill: rgb(255 246 220 / .035); stroke: rgb(255 255 255 / .14); stroke-width: 1; }
  body.wt-A2 .stone.selected path.body { fill: rgb(255 226 125 / .06); stroke: var(--accent); stroke-width: 1.3; }
  body.wt-A2 .stone.keep text { fill: #d9d2bd; }
  body.wt-A2 .free-area text, body.wt-A2 .gone text { stroke: rgb(9 8 5 / .18); stroke-width: 5px; }
  body.wt-A2 .primary:disabled { opacity: 1; background: rgb(255 255 255 / .08); color: #fffbea66; }

  #wt { position: fixed; left: 16px; bottom: 84px; z-index: 9999; width: 236px; padding: 12px 14px; border-radius: 14px;
    background: #1c1810b3; border: 1px solid #ffffff1f; box-shadow: inset 0 1px 0 #ffffff26, 0 8px 28px #0007;
    backdrop-filter: blur(24px) saturate(1.6); font: 12px -apple-system, "PingFang SC", sans-serif; color: #f3ead2; }
  #wt b { display: block; font-weight: 600; margin: 8px 0 4px; } #wt b:first-child { margin-top: 0; }
  #wt p { margin: 6px 0 0; color: #a39a83; line-height: 1.45; }
  #wt input[type=range] { width: 100%; }
  #wt .seg { display: flex; flex-wrap: wrap; gap: 4px; }
  #wt .seg button { border: 0; border-radius: 99px; padding: 3px 10px; font: inherit; color: #c9bfa4; background: #ffffff12; cursor: pointer; }
  #wt .seg button.on { background: #ffe27d; color: #1a1408; font-weight: 600; }
  #wt .x { position: absolute; right: 10px; top: 8px; color: #8a8270; cursor: pointer; }
`;
// Built in the page. Each scheme also sets its own depth; the slider can still move it.
const PANEL_JS = `(() => {
  const NOTE = {
    now: '现在 App 里的样子：30%，石头不变',
    A: '石头也是玻璃：只有推荐清理是实心月光黄，其他石头半透明加细亮边；去掉黑缝和黑描边',
    B: '石头不变，背景深一点（55%），透得少',
    A2: '和 A 一样，但可以清理的石头去掉边框，填色稍微亮一点',
  };
  const DEPTH = { now: 30, A: 30, A2: 30, B: 55 };
  const p = document.createElement('div'); p.id = 'wt';
  p.innerHTML = '<span class="x" title="收起">×</span><b>方案</b><div class="seg" id="wtS">' +
    '<button data-v="now" class="on">现在</button><button data-v="A">A 玻璃石头</button><button data-v="A2">A 无边框</button><button data-v="B">B 深一点</button></div>' +
    '<p id="wtN"></p><b>深浅 <span id="wtA"></span></b><input id="wtR" type="range" min="0" max="100">';
  document.body.append(p);
  const r = p.querySelector('#wtR');
  const depth = (v) => { r.value = v; document.documentElement.style.setProperty('--wt-a', v / 100); p.querySelector('#wtA').textContent = v + '%'; };
  r.oninput = () => depth(+r.value);
  const pick = (v) => {
    p.querySelectorAll('#wtS button').forEach((x) => x.classList.toggle('on', x.dataset.v === v));
    document.body.classList.remove('wt-A', 'wt-A2', 'wt-B'); if (v !== 'now') document.body.classList.add('wt-' + v);
    p.querySelector('#wtN').textContent = NOTE[v]; depth(DEPTH[v]);
  };
  p.querySelectorAll('#wtS button').forEach((b) => b.onclick = () => pick(b.dataset.v));
  p.querySelector('.x').onclick = () => { p.hidden = true; };
  pick('now');
})()`;

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  const w = new BrowserWindow({
    width: 1180, height: 760, minWidth: 860, minHeight: 540, title: 'Cleaner · 透明测试',
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 13 },
    vibrancy: 'under-window', visualEffectState: 'followWindow', backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: false, contextIsolation: true },
  });
  await w.loadFile(path.join(root, 'src', 'renderer', 'index.html'));
  await w.webContents.insertCSS(PANEL_CSS);
  await w.webContents.executeJavaScript(PANEL_JS);
  await w.webContents.executeJavaScript(`document.getElementById('bigScanBtn').click()`);
});
app.on('window-all-closed', () => app.quit());
