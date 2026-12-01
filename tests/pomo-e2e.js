const { chromium } = require('playwright');
const assert = require('assert');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = new Date('2026-11-23T10:00:00');
let n = 0; const ok = (m) => console.log('  ok  ' + m);
(async () => {
  const browser = await chromium.launch(); const errs = [];
  const mk = async (name, w, h) => {
    const ctx = await browser.newContext({ viewport: { width: w || 1280, height: h || 800 }, serviceWorkers: 'block' }); const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(name + ': ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(name + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept());
    await p.addInitScript(() => { window.__notes = []; window.Notification = class { constructor(t, o) { window.__notes.push([t, o && o.body]); } static get permission() { return 'granted'; } static requestPermission() { return Promise.resolve('granted'); } close() {} }; });
    await p.clock.install({ time: T0 });
    await p.goto('http://localhost:8082/'); await p.waitForFunction(() => window.pomodoro && ROWS.length > 0 && document.querySelector('#poChip') && document.querySelector('.po-badge'), null, { timeout: 15000 });
    return p;
  };
  const cmd = (p, c) => p.evaluate((x) => pomodoro.command(x), c);
  const st = (p) => p.evaluate(() => pomodoro.state());
  const logs = (p) => p.evaluate(() => pomodoro.log());
  const until = (p, fn, arg, ms) => p.waitForFunction(fn, arg, { timeout: ms || 12000 });
  const ff = async (p, ms) => { await p.clock.fastForward(ms); await sleep(700); };
  const A = await mk('PC');

  console.log('Setup');
  const task = await A.evaluate(() => { const c = colIdx('Index'), s = colIdx('Status'); const r = ROWS.find((x) => x[s] === 'Not Started') || ROWS.find((x) => !['Done', 'Suspended', 'Routine'].includes(x[s])); return { key: String(r[c]), status: r[s] }; });
  const rowStatus = (p, k) => p.evaluate((kk) => { const r = ROWS.find((x) => String(x[colIdx('Index')]) === kk); return { status: r[colIdx('Status')], prog: r[colIdx('Progress %')] }; }, k);
  await cmd(A, 'focus 2'); await cmd(A, 'short 1'); await cmd(A, 'long 3');
  assert.deepStrictEqual(await A.evaluate(() => { const s = pomodoro.settings(); return [s.focus, s.short, s.long]; }), [2, 1, 3]); ok('lengths set from the console (2 / 1 / 3 min)');
  // settings through the real panel UI
  await A.click('#poChip'); await A.waitForSelector('#poPanel'); await A.click('#poPanel [data-tab="settings"]');
  await A.check('#poPanel [data-set="progressFromEstimate"]'); await sleep(200);
  assert.strictEqual(await A.evaluate(() => pomodoro.settings().progressFromEstimate), true); ok('setting changed in the panel is stored');
  await A.keyboard.press('Escape'); assert(!(await A.$('#poPanel'))); ok('Escape closes the panel');
  await cmd(A, 'est 3 ' + task.key); await sleep(600);
  const plannerDur = await A.evaluate((k) => { const o = JSON.parse(localStorage.getItem('npmconsole:planner-v1') || '{}'); return o.meta && o.meta[k] && o.meta[k].dur; }, task.key);
  assert.strictEqual(plannerDur, 6); ok('estimate of 3 pomodoros set the planner duration to 6 min (3 x 2)');

  console.log('A focus session');
  await cmd(A, 'start ' + task.key); await sleep(300);
  let s = await st(A); assert(s.running && s.phase === 'focus' && s.task === task.key && s.total === 120000); ok('session started on the task');
  if (task.status === 'Not Started') { assert.strictEqual((await rowStatus(A, task.key)).status, 'In Progress'); ok('Not Started task moved to In Progress'); }
  assert(await A.isVisible('#poWidget')); assert(/^🍅 \d\d:\d\d/.test(await A.textContent('#poChip'))); assert(/🍅 \d\d:\d\d/.test(await A.title())); ok('widget, chip and window title show the countdown');
  await ff(A, 30000); await A.click('#poWidget [data-po="toggle"]'); await sleep(200);
  s = await st(A); assert(!s.running); const rem0 = s.remaining; assert(Math.abs(rem0 - 90000) < 2500, 'remaining ' + rem0);
  await ff(A, 5 * 60000); s = await st(A); assert(!s.running && s.remaining === rem0); ok('pause holds the time (' + Math.round(rem0 / 1000) + ' s left, unchanged after 5 min)');
  await A.keyboard.press('Alt+p'); await sleep(200); s = await st(A); assert(s.running); assert(Math.abs((s.endAt - (await A.evaluate(() => Date.now()))) - rem0) < 2500); ok('Alt+P resumes with the same remaining time');
  await ff(A, 100000); await until(A, () => pomodoro.log().length >= 1);
  let L = await logs(A); s = await st(A);
  assert(L[0].done && L[0].sec === 120 && String(L[0].task) === task.key, JSON.stringify(L[0])); assert(s.cycle === 1 && s.phase === 'short' && s.running && s.total === 60000); ok('session finished: logged (120 s), cycle 1, short break started automatically');
  const notes1 = await A.evaluate(() => window.__notes.map((x) => x[0])); assert(notes1.some((t) => /Focus session finished/.test(t))); assert((await A.evaluate(() => window.__pomoSounds)).length >= 1); ok('system notification and sound fired');
  const tt = await A.evaluate((k) => { const i = ROWS.findIndex((r) => String(r[colIdx('Index')]) === k); return timeTrackHtml(i); }, task.key); assert(/2m/.test(tt) && /🍅 1\/3/.test(tt), tt); ok('task time total shows 2m and the badge shows 1/3');
  const r1 = await rowStatus(A, task.key); assert(Math.abs(r1.prog - 0.33) < 0.011, 'progress ' + r1.prog); ok('progress % followed the estimate (1 of 3 = 33%)');
  await ff(A, 61000); await until(A, () => pomodoro.state().pending === true); s = await st(A); assert(s.phase === 'focus' && !s.running); ok('break over: next focus waits for me (no auto-start)');
  assert((await A.evaluate(() => window.__notes.length)) >= 2); ok('second notification for the end of the break');
  for (let i = 2; i <= 4; i++) {
    await A.keyboard.press('Alt+p'); await sleep(200); await ff(A, 125000); await until(A, (c) => pomodoro.log().filter((e) => e.done).length >= c, i);
    s = await st(A);
    if (i < 4) { assert(s.phase === 'short'); await ff(A, 61000); await until(A, () => pomodoro.state().pending === true); }
  }
  s = await st(A); assert(s.phase === 'long' && s.running && s.total === 180000 && s.cycle === 4); ok('long break (3 min) after the 4th focus session');
  await ff(A, 185000); await until(A, () => pomodoro.state().pending === true);
  const tt2 = await A.evaluate((k) => { const i = ROWS.findIndex((r) => String(r[colIdx('Index')]) === k); return timeTrackHtml(i); }, task.key); assert(/8m/.test(tt2) && /4\/3/.test(tt2), tt2); ok('time total 8m after four sessions, badge 4/3 (estimate exceeded)');

  console.log('Interruptions and strict mode');
  await A.keyboard.press('Alt+p'); await sleep(200); await ff(A, 90000); await cmd(A, 'stop'); await sleep(300);
  L = await logs(A); const last = L[L.length - 1]; assert(!last.done && last.sec >= 89 && last.sec <= 92, JSON.stringify(last)); assert((await st(A)).phase === 'idle'); ok('stopping after 90 s logs an interrupted session and goes idle');
  await A.evaluate(() => pomodoro.command('start')); await sleep(300);
  await A.evaluate(async () => { const o = JSON.parse(localStorage.getItem('npmconsole:pomodoro-v1')); o.settings.strict = true; localStorage.setItem('npmconsole:pomodoro-v1', JSON.stringify(o)); await pomodoro.reload(); });
  await cmd(A, 'pause'); assert((await st(A)).running); ok('strict mode refuses to pause');
  await cmd(A, 'stop'); await A.evaluate(async () => { const o = JSON.parse(localStorage.getItem('npmconsole:pomodoro-v1')); o.settings.strict = false; localStorage.setItem('npmconsole:pomodoro-v1', JSON.stringify(o)); await pomodoro.reload(); });

  console.log('Meetings');
  await cmd(A, 'focus 25');
  await A.evaluate(async () => { const r = JSON.parse(localStorage.getItem('npmconsole:planner-v1') || '{}'); const s = Date.now() + 10 * 60000; r.events = (r.events || []).concat([{ id: 'e-meet', title: 'Customer call', start: s, end: s + 3600000, allDay: false, blocks: true, color: '#3FD6C5', repeat: 'none', interval: 1, byday: [], until: null, count: 0, skip: [] }]); localStorage.setItem('npmconsole:planner-v1', JSON.stringify(r)); if (window.planner.reload) await planner.reload(); });
  await cmd(A, 'start ' + task.key); await sleep(500); s = await st(A);
  assert((s.total === 8 * 60000 || s.total === 9 * 60000) && /Customer call/.test(s.cap), JSON.stringify([s.total, s.cap])); ok('25 min session shortened to ' + s.total / 60000 + ' min so it ends before "Customer call" (meeting in 10 min, 1 min margin)');
  await ff(A, 5.5 * 60000); await until(A, () => window.__notes.some((x) => /Meeting soon/.test(x[0])), null, 20000); ok('"Meeting soon" warning fired 5 min before the meeting');
  await cmd(A, 'stop');

  console.log('Reload, panel, widget');
  await cmd(A, 'focus 2'); await cmd(A, 'start ' + task.key); await sleep(400); const before = await st(A);
  await A.reload(); await A.waitForFunction(() => window.pomodoro && document.querySelector('#poChip'), null, { timeout: 15000 }); await sleep(800);
  s = await st(A); assert(s.running && s.endAt === before.endAt && s.task === task.key); assert(await A.isVisible('#poWidget')); ok('a running session survives a reload');
  const box0 = await (await A.$('.po-w-head')).boundingBox(); await A.mouse.move(box0.x + 20, box0.y + 8); await A.mouse.down(); await A.mouse.move(box0.x - 200, box0.y - 150, { steps: 6 }); await A.mouse.up();
  const box1 = await (await A.$('.po-w-head')).boundingBox(); assert(Math.abs(box1.x - box0.x) > 100); assert(await A.evaluate(() => JSON.parse(localStorage.getItem('pomodoro-ui-v1')).x != null)); ok('widget can be dragged and remembers its place');
  await A.click('#poWidget [data-po="min"]'); assert(await A.evaluate(() => document.querySelector('#poWidget').classList.contains('collapsed'))); await A.click('#poWidget'); ok('widget collapses to a pill and expands again');
  await A.click('#poChip'); await A.waitForSelector('#poPanel');
  for (const t of ['timer', 'stats', 'history', 'settings']) { await A.click('#poPanel [data-tab="' + t + '"]'); await sleep(250); assert((await A.textContent('#poPanel .po-body')).length > 20, t); }
  await A.click('#poPanel [data-tab="stats"]'); const stText = await A.textContent('#poPanel .po-body'); const doneN = (await logs(A)).filter((e) => e.done).length; assert(stText.includes(String(doneN)) && /Where the time went/.test(stText)); ok('panel tabs render; stats include ' + doneN + ' finished pomodoros');
  await A.click('#poPanel [data-tab="history"]'); const nHist = await A.$$eval('#poPanel .po-tbl tr', (x) => x.length - 1); await A.click('#poPanel [data-po="del"]'); await sleep(300);
  assert.strictEqual((await A.$$eval('#poPanel .po-tbl tr', (x) => x.length - 1)), nHist - 1); ok('history entry deleted');
  await A.keyboard.press('Escape'); await cmd(A, 'stop');
  const stats = JSON.parse(JSON.stringify(await A.evaluate(() => pomodoro.stats()))); assert(stats.today.n >= 4); ok('stats API: today ' + stats.today.n + ', streak ' + stats.streak);

  console.log('Sync between two devices');
  const B = await mk('phone', 412, 900);
  const tokenCfg = { on: true, mode: 'relay', relay: { url: 'http://127.0.0.1:8083', token: 'pomo-sync-token-123' }, interval: 60 };
  for (const p of [A, B]) await p.evaluate((c) => { localStorage.setItem('npmconsole:sync-config-v1', JSON.stringify(c)); }, tokenCfg);
  await A.reload(); await A.waitForFunction(() => window.appSync && window.pomodoro, null, { timeout: 15000 }); await sleep(800);
  await cmd(A, 'start ' + task.key); await sleep(300);
  await A.evaluate(() => window.appSync.syncNow());
  await B.reload(); await B.waitForFunction(() => window.appSync && window.pomodoro, null, { timeout: 15000 });
  const bp = B.evaluate(() => window.appSync.syncNow()); await B.waitForSelector('#syncAsk', { timeout: 15000 }); await B.click('#syncAsk button[data-i="0"]'); await bp; await sleep(600);
  const aLog = await logs(A), bLog = await logs(B); assert.strictEqual(bLog.length, aLog.length); ok('B received all ' + bLog.length + ' history entries');
  assert.strictEqual(await B.evaluate(() => pomodoro.settings().focus), 2); ok('settings (focus = 2 min) synced');
  assert.strictEqual(await B.evaluate((k) => { try { return JSON.parse(localStorage.getItem('npmconsole:pomodoro-v1')).tasks[k].est; } catch (e) { return null; } }, task.key), 3); ok('per-task estimate synced');
  const sa = await st(A), sb = await st(B); assert(sb.running && sb.endAt === sa.endAt && sb.task === task.key); assert(await B.isVisible('#poWidget')); ok('running timer is live on the other device with the same end time');
  await cmd(A, 'stop'); await A.evaluate(() => window.appSync.syncNow()); await B.evaluate(() => window.appSync.syncNow()); await sleep(500);
  assert.strictEqual((await st(B)).phase, 'idle'); assert.strictEqual((await B.textContent('#poChip')).trim(), '🍅 Focus'); assert(!/🍅 \d\d:\d\d/.test(await B.title())); assert(!(await B.isVisible('#poWidget'))); ok('stopping on one device stops it on the other; chip, title and widget reset');
  await cmd(B, 'start ' + task.key); await sleep(500); await B.screenshot({ path: '/tmp/po-phone.png' }); await B.click('#poChip'); await B.waitForSelector('#poPanel'); await sleep(300); await B.screenshot({ path: '/tmp/po-phone-panel.png' });
  console.log(errs.length ? '\nPAGE ERRORS:\n' + errs.join('\n') : '\nno page errors');
  await browser.close();
})().catch((e) => { console.error('\nFAIL:', e.message); process.exit(1); });
