// Checks the Windows app's Pomodoro plumbing (mini timer window, taskbar/tray updates, command relay) against a stubbed Electron.
const Module = require('module'), path = require('path'), os = require('os'), fs = require('fs'), assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pomot-')), on = {}, handle = {}, noop = () => {};
class BW {
  constructor(o) { this.o = o; this.ev = {}; this.destroyed = false; this.shown = false; this.wc = { sent: [], ev: {}, send: (c, d) => this.wc.sent.push([c, d]), on: (e, f) => { this.wc.ev[e] = f; } }; this.webContents = this.wc; BW.made.push(this); }
  loadFile(p) { this.file = p; } setAlwaysOnTop(v, lvl) { this.top = [v, lvl]; } once(e, f) { this.ev[e] = f; } on(e, f) { this.ev[e] = f; } show() { this.shown = true; }
  isDestroyed() { return this.destroyed; } close() { this.destroyed = true; if (this.ev.closed) this.ev.closed(); } getBounds() { return { x: 111, y: 222, width: 250, height: 156 }; }
}
BW.made = [];
const electron = {
  app: new Proxy({ getPath: () => tmp, getVersion: () => '1.0.0', whenReady: () => new Promise(noop), requestSingleInstanceLock: () => true, isPackaged: false }, { get: (t, k) => (k in t ? t[k] : noop) }),
  ipcMain: { handle: (n, f) => { handle[n] = f; }, on: (n, f) => { on[n] = f; } },
  BrowserWindow: BW, globalShortcut: { register: noop, unregisterAll: noop }, Tray: class {}, Menu: { buildFromTemplate: noop }, nativeImage: { createFromPath: () => ({ resize: () => ({}) }) }, shell: {}, dialog: {},
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) }
};
const orig = Module._load; Module._load = function (req, ...a) { return req === 'electron' ? electron : orig.call(this, req, ...a); };
const root = path.join(__dirname, '..', 'npm-console-desktop');
require(path.join(root, 'main.js'));
Module._load = orig;
(async () => {
  for (const n of ['pomo:update', 'pomo:flash', 'pomo:close', 'pomo:cmd']) assert(on[n], 'listener ' + n);
  assert(handle['pomo:widget'], 'handler pomo:widget');
  on['pomo:update']({}, { phase: 'focus', running: true, endAt: Date.now() + 60000, total: 120000, label: 'Focus', title: 'Task', cycle: 0, every: 4, done: 0, goal: 8 });
  assert.strictEqual(await handle['pomo:widget']({}, true), true);
  assert.strictEqual(BW.made.length, 1); const w = BW.made[0];
  assert.strictEqual(w.o.frame, false); assert.strictEqual(w.o.alwaysOnTop, true); assert.strictEqual(w.o.skipTaskbar, true);
  assert.strictEqual(w.o.webPreferences.contextIsolation, true); assert.strictEqual(w.o.webPreferences.nodeIntegration, false); assert.strictEqual(w.o.webPreferences.sandbox, true);
  assert(fs.existsSync(w.o.webPreferences.preload) && fs.existsSync(w.file), 'preload and page exist'); assert(/widget\.html$/.test(w.file));
  assert.deepStrictEqual(w.top, [true, 'floating']); assert(w.o.x >= 0 && w.o.x <= 1920 - 250, 'placed on screen: ' + w.o.x);
  w.ev['ready-to-show'](); assert(w.shown); w.wc.ev['did-finish-load'](); assert(w.wc.sent.some(([c, d]) => c === 'pomo:state' && d.title === 'Task'), 'state sent after load');
  assert.strictEqual(await handle['pomo:widget']({}, true), true); assert.strictEqual(BW.made.length, 1, 'only one mini window');
  on['pomo:update']({}, { phase: 'focus', running: false, remaining: 5000, total: 120000, label: 'Focus', title: 'Task', cycle: 0, every: 4, done: 1, goal: 8 });
  assert.strictEqual(w.wc.sent.filter(([c]) => c === 'pomo:state').length, 2, 'updates reach the window');
  w.ev.moved(); assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'pomo-widget.json'), 'utf8')), { x: 111, y: 222 }); 
  on['pomo:cmd']({}, 'rm -rf'); on['pomo:cmd']({}, 'toggle'); // unknown commands are ignored, valid ones do not crash without a main window
  on['pomo:flash']({});
  on['pomo:close']({}); assert(w.destroyed); assert.strictEqual(await handle['pomo:widget']({}, true), true); assert.strictEqual(BW.made.length, 2, 'reopens after closing');
  assert(BW.made[1].o.x === 111 && BW.made[1].o.y === 222, 'reopens where it was left');
  assert.strictEqual(await handle['pomo:widget']({}, false), false); assert(BW.made[1].destroyed);
  const pre = fs.readFileSync(path.join(root, 'preload.js'), 'utf8'); assert(/pomo:\s*\{/.test(pre) && /pomo:cmd/.test(pre));
  const cfg = fs.readFileSync(path.join(root, 'electron-builder.config.js'), 'utf8'); assert(/widget\.html/.test(cfg) && /widget-preload\.js/.test(cfg), 'packaged');
  console.log('electron pomodoro window + taskbar plumbing: all checks passed'); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
