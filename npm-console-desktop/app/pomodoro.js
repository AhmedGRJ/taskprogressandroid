/* pomodoro.js: focus timer wired into the dashboard.
 *
 * - Timestamp based (survives reloads, sleep and hidden tabs); ticks from a Web Worker so browsers cannot throttle it.
 * - Linked to tasks: minutes count toward the task's time, status and progress can follow, estimates feed the planner,
 *   sessions are shortened to end before the next meeting, Focus Mode can switch on by itself.
 * - Alerts: in-app banner, sound (synthesised, 5 tones), system notification, vibration, window title, taskbar progress
 *   (desktop app), scheduled native notifications + an ongoing notification (Android app).
 * - Widget: floating timer (draggable, collapsible), tab-bar chip, optional always-on-top mini window (desktop app).
 * - Everything (settings, history, per-task estimates and the running timer) syncs through sync-core.js.
 */
(() => {
  'use strict';
  if (window.pomodoro) return;
  const KEY = 'pomodoro-v1', UIK = 'pomodoro-ui-v1', MIN = 60000;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const toast = (m, o) => { if (typeof showToast === 'function') showToast(m, o); };
  const hhmm = (ts) => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return pad(Math.floor(s / 60)) + ':' + pad(s % 60); };
  const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const fmtMin = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? Math.floor(m / 60) + 'h' + pad(m % 60) : m + 'm'; };

  const DEF = {
    focus: 25, short: 5, long: 15, every: 4, goal: 8,
    autoBreak: true, autoFocus: false, strict: false, pickNext: 'planner',
    notify: true, sound: true, tone: 'bell', volume: 0.7, vibrate: true, titleTimer: true, meetingWarn: 5,
    logToTask: true, markInProgress: true, progressFromEstimate: false, estToPlanner: true, focusMode: false, fitMeetings: true,
    share: true
  };
  const LABEL = { focus: 'Focus', short: 'Short break', long: 'Long break', idle: 'Ready' };
  const idleState = () => ({ phase: 'idle', running: false, pending: false, task: null, title: '', endAt: 0, remaining: 0, total: 0, cycle: 0, startedAt: 0, segStart: 0, active: 0, cap: '', v: 0, by: '' });
  const fresh = () => ({ settings: Object.assign({}, DEF), state: idleState(), tasks: {}, log: [] });
  let D = fresh();

  const rid = () => Math.random().toString(36).slice(2, 10);
  const devId = (() => { try { let d = localStorage.getItem('pomodoro-dev'); if (!d) { d = rid(); localStorage.setItem('pomodoro-dev', d); } return d; } catch (e) { return rid(); } })();
  let ui = { widget: 'auto', x: null, y: null, collapsed: false, quietRemote: false };
  try { Object.assign(ui, JSON.parse(localStorage.getItem(UIK) || '{}')); } catch (e) { /* defaults */ }
  const saveUI = () => { try { localStorage.setItem(UIK, JSON.stringify(ui)); } catch (e) { /* ignore */ } };

  /* ---------- storage ---------- */
  async function load() {
    let o = null;
    try { const r = await AppStorage.get(KEY, false); o = r && r.value ? JSON.parse(r.value) : null; } catch (e) { o = null; }
    const d = fresh();
    if (o && typeof o === 'object') {
      Object.assign(d.settings, o.settings || {});
      Object.assign(d.state, o.state || {});
      d.tasks = o.tasks && typeof o.tasks === 'object' ? o.tasks : {};
      d.log = Array.isArray(o.log) ? o.log.filter((e) => e && e.id) : [];
    }
    D = d;
  }
  async function save() {
    D.state.v = (D.state.v || 0) + 1; D.state.by = devId;
    if (D.log.length > 3000) D.log = D.log.slice(-3000);
    try { await AppStorage.set(KEY, JSON.stringify(D), false); } catch (e) { /* storage full or blocked */ }
  }
  const S = () => D.state, CFG = () => D.settings;

  /* ---------- tasks ---------- */
  const colI = (n) => (typeof colIdx === 'function' ? colIdx(n) : -1);
  function rowOfKey(key) {
    if (key == null || typeof ROWS === 'undefined') return -1;
    const c = colI('Index'); if (c < 0) return -1;
    return ROWS.findIndex((r) => String(r[c]) === String(key));
  }
  function titleOf(key) {
    const i = rowOfKey(key); if (i < 0) return null;
    const r = ROWS[i]; return r[colI('Task')] || r[colI('Sub-Topic')] || '(untitled)';
  }
  const titleFor = (key) => (key == null ? '' : titleOf(key) || (S().task === key && S().title) || 'Task ' + key);
  function openTasks() {
    if (typeof ROWS === 'undefined') return [];
    const c = colI('Index'), si = colI('Status'), di = colI('Due Date'), pi = colI('Priority'), ti = colI('Topic');
    const rank = { High: 0, Medium: 1, Low: 2 };
    return ROWS.map((r, i) => ({ key: String(c >= 0 ? r[c] : i + 1), title: r[colI('Task')] || r[colI('Sub-Topic')] || '(untitled)', topic: ti >= 0 ? r[ti] : '', due: di >= 0 && r[di] ? String(r[di]).slice(0, 10) : '', pri: pi >= 0 ? r[pi] : '', status: si >= 0 ? r[si] : '' }))
      .filter((t) => !['Done', 'Suspended', 'Routine'].includes(t.status))
      .sort((a, b) => ((rank[a.pri] != null ? rank[a.pri] : 1) - (rank[b.pri] != null ? rank[b.pri] : 1)) || String(a.due || '9').localeCompare(String(b.due || '9')));
  }
  const prefs = (key) => (key != null && D.tasks[key]) || {};
  function lens(key) { const t = prefs(key), c = CFG(); return { focus: t.focus || c.focus, short: t.brk || c.short, long: c.long }; }
  // totals per task, rebuilt only when the history changes (the table asks for every row on each render)
  let agg = { sig: null, map: {} };
  function totals() {
    const l = D.log; let sum = 0;
    for (let i = 0; i < l.length; i++) sum += (l[i].sec || 0) + (l[i].done ? 100000 : 0);
    const sig = l.length + '|' + (l.length ? l[l.length - 1].id : '') + '|' + sum;
    if (agg.sig !== sig) {
      const map = {};
      l.forEach((e) => { if (e.kind !== 'focus') return; const k = String(e.task), m = map[k] || (map[k] = { n: 0, sec: 0 }); m.sec += e.sec || 0; if (e.done) m.n++; });
      agg = { sig, map };
    }
    return agg.map;
  }
  const doneCount = (key) => (totals()[String(key)] || { n: 0 }).n;
  const secondsFor = (key) => (totals()[String(key)] || { sec: 0 }).sec;

  /* ---------- sound, vibration ---------- */
  let ac = null;
  function audio() {
    if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; try { ac = new C(); } catch (e) { return null; } }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  }
  ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => { if (!ac) audio(); }, { once: true, capture: true }));
  const TONES = {
    bell: [[880, 0, 1.4, 'sine'], [1320, 0, 1.0, 'sine'], [1760, 0.02, 0.7, 'sine']],
    chime: [[659, 0, 0.5, 'sine'], [784, 0.18, 0.5, 'sine'], [988, 0.36, 0.5, 'sine'], [1319, 0.54, 1.0, 'sine']],
    digital: [[1000, 0, 0.12, 'square'], [1000, 0.2, 0.12, 'square'], [1000, 0.4, 0.12, 'square']],
    wood: [[320, 0, 0.09, 'triangle'], [240, 0.12, 0.12, 'triangle']],
    soft: [[523, 0, 0.9, 'sine'], [659, 0.25, 0.9, 'sine']]
  };
  function playTone(name, vol) {
    const a = audio(); if (!a) return;
    (TONES[name] || TONES.bell).forEach(([f, t0, dur, type]) => {
      const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + t0;
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * 0.3), t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
    });
  }
  window.__pomoSounds = [];

  /* ---------- notifications ---------- */
  const nativeLN = () => (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() ? (Capacitor.Plugins || {}).LocalNotifications : null);
  const isQuiet = () => S().by && S().by !== devId && ui.quietRemote;
  async function askPermission() {
    const LN = nativeLN();
    try { if (LN) { const p = await LN.checkPermissions(); if (p.display !== 'granted') await LN.requestPermissions(); return; } } catch (e) { return; }
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) { /* ignore */ } }
  }
  async function sysNotify(title, body, tag) {
    if (!CFG().notify || nativeLN() || !('Notification' in window) || Notification.permission !== 'granted') return;
    const opt = { body, tag: tag || 'pomodoro', renotify: true, silent: true, icon: 'icons/icon-192.png' };
    try {
      const reg = navigator.serviceWorker && navigator.serviceWorker.getRegistration ? await navigator.serviceWorker.getRegistration() : null;
      if (reg && reg.showNotification) { await reg.showNotification(title, Object.assign({ data: { pomodoro: true }, actions: S().pending ? [{ action: 'go', title: 'Start ' + LABEL[S().phase].toLowerCase() }] : [] }, opt)); return; }
    } catch (e) { /* fall back */ }
    try { const n = new Notification(title, opt); n.onclick = () => { try { window.focus(); } catch (e) { /* ignore */ } n.close(); }; } catch (e) { /* ignore */ }
  }
  function alertUser(title, body, tag) {
    toast('🍅 ' + title + (body ? ': ' + body : ''));
    $('#poChip') && $('#poChip').classList.add('po-flash'); setTimeout(() => { $('#poChip') && $('#poChip').classList.remove('po-flash'); }, 4000);
    if (isQuiet()) return;
    if (CFG().sound) { playTone(CFG().tone, CFG().volume); window.__pomoSounds.push(CFG().tone); }
    if (CFG().vibrate && navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch (e) { /* ignore */ } }
    sysNotify(title, body, tag);
    if (window.desktop && desktop.pomo && desktop.pomo.flash) { try { desktop.pomo.flash(); } catch (e) { /* ignore */ } }
  }
  let channelsMade = false;
  async function nativeSync() {
    const LN = nativeLN(); if (!LN) return;
    try {
      if (!channelsMade) {
        await LN.createChannel({ id: 'pomodoro', name: 'Pomodoro alerts', description: 'End of a focus session or break', importance: 5, visibility: 1, vibration: true });
        await LN.createChannel({ id: 'pomodoro-run', name: 'Pomodoro running', description: 'Shows the running timer', importance: 2, visibility: 1, vibration: false });
        channelsMade = true;
      }
      await LN.cancel({ notifications: [{ id: 7001 }, { id: 7002 }] });
      const s = S(); if (!s.running || !CFG().notify) return;
      const what = s.phase === 'focus' ? 'Focus session finished' : 'Break is over';
      const next = s.phase === 'focus' ? 'Time for a break.' : 'Ready for the next focus session.';
      const t = titleFor(s.task);
      await LN.schedule({ notifications: [
        { id: 7001, title: '🍅 ' + what, body: (t ? t + '. ' : '') + next, channelId: 'pomodoro', autoCancel: true, schedule: { at: new Date(s.endAt), allowWhileIdle: true } },
        { id: 7002, title: '🍅 ' + LABEL[s.phase] + ' until ' + hhmm(s.endAt), body: t || 'Pomodoro timer', channelId: 'pomodoro-run', ongoing: true, autoCancel: false, schedule: { at: new Date(Date.now() + 800) } }
      ] });
    } catch (e) { /* plugin not installed or permission refused */ }
  }

  /* ---------- background-proof ticker ---------- */
  let worker = null, fallback = null;
  function ticker(on) {
    if (on) {
      if (worker || fallback) return;
      try {
        const url = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(1)},500)'], { type: 'text/javascript' }));
        worker = new Worker(url); worker.onmessage = tick;
      } catch (e) { fallback = setInterval(tick, 500); }
    } else {
      if (worker) { worker.terminate(); worker = null; }
      if (fallback) { clearInterval(fallback); fallback = null; }
    }
  }
  const remainingMs = () => { const s = S(); return s.running ? Math.max(0, s.endAt - Date.now()) : (s.remaining || 0); };
  const activeMs = () => { const s = S(); return (s.active || 0) + (s.running ? Math.max(0, Date.now() - (s.segStart || Date.now())) : 0); };

  /* ---------- meetings (from the planner) ---------- */
  let mcache = { t: 0, v: null }, warned = 0;
  async function nextMeeting(force) {
    if (!force && Date.now() - mcache.t < 20000) return mcache.v;
    let v = null;
    try {
      if (window.planner && planner.agenda) {
        const n = Date.now(), a = await planner.agenda(0);
        v = a.filter((x) => x.type === 'ev' && x.s > n).sort((p, q) => p.s - q.s)[0] || null;
      }
    } catch (e) { v = null; }
    mcache = { t: Date.now(), v };
    return v;
  }
  async function suggest() {
    const c = CFG(); if (c.pickNext === 'none') return null;
    if (c.pickNext === 'planner' && window.planner && planner.agenda) {
      try {
        const n = Date.now(), a = await planner.agenda(0);
        const cur = a.find((x) => x.type === 'task' && !x.done && x.key && x.s <= n && n < x.e);
        const nxt = a.filter((x) => x.type === 'task' && !x.done && x.key && x.e > n).sort((p, q) => p.s - q.s)[0];
        const p = cur || nxt; if (p) return { key: String(p.key), title: p.title };
      } catch (e) { /* fall through */ }
    }
    const t = openTasks()[0]; return t ? { key: t.key, title: t.title } : null;
  }

  /* ---------- the engine ---------- */
  function addLog(e) { const i = D.log.findIndex((x) => x.id === e.id); if (i >= 0) D.log[i] = e; else D.log.push(e); D.log.sort((a, b) => a.start - b.start); }
  async function updateTask(key, patch) {
    const i = rowOfKey(key); if (i < 0) return;
    try { if (window.planner && planner.updateRow) await planner.updateRow(i, patch); else { Object.keys(patch).forEach((k) => { const c = colI(k); if (c >= 0) ROWS[i][c] = patch[k]; }); if (typeof commitChange === 'function') await commitChange(); } } catch (e) { /* the log is kept even if the task cannot be updated */ }
  }
  function stopStopwatch() {
    try {
      if (typeof RUNNING_TIMER !== 'undefined' && RUNNING_TIMER && typeof toggleTimer === 'function' && typeof rowHistoryKey === 'function') {
        const i = ROWS.findIndex((r, ix) => rowHistoryKey(ix) === RUNNING_TIMER.rowKey);
        if (i >= 0) { toggleTimer(i); toast('The task stopwatch was stopped: the focus session counts the time now.'); }
      }
    } catch (e) { /* ignore */ }
  }
  let turnedFocus = false;
  function focusModeOn() { const b = document.body; if (CFG().focusMode && !b.classList.contains('focus-mode') && $('#focusBtn')) { $('#focusBtn').click(); turnedFocus = true; } }
  function focusModeOff() { if (turnedFocus && document.body.classList.contains('focus-mode') && $('#focusBtn')) $('#focusBtn').click(); turnedFocus = false; }

  async function begin(kind, task, o) {
    o = o || {};
    const s = S(), c = CFG(), L = lens(task), at = o.at || Date.now();
    let minutes = o.minutes || (kind === 'focus' ? L.focus : kind === 'short' ? L.short : L.long), cap = '';
    if (kind === 'focus' && c.fitMeetings && !o.noFit) {
      const m = await nextMeeting(true);
      if (m) {
        const room = m.s - at - MIN;
        if (room < minutes * MIN) {
          if (room >= 5 * MIN) { minutes = Math.floor(room / MIN); cap = 'Shortened to ' + minutes + ' min to end before \u201c' + m.title + '\u201d at ' + hhmm(m.s); }
          else if (room > 0) toast('\u201c' + m.title + '\u201d starts in ' + Math.max(1, Math.round((m.s - at) / MIN)) + ' min.');
        }
      }
    }
    if (kind === 'focus') {
      if (!s.startedAt || dayKey(s.startedAt) !== dayKey(at)) s.cycle = 0;
      if (c.logToTask) stopStopwatch();
      focusModeOn();
      if (task != null && c.markInProgress) { const i = rowOfKey(task); if (i >= 0 && ROWS[i][colI('Status')] === 'Not Started') updateTask(task, { Status: 'In Progress' }); }
    }
    Object.assign(s, { phase: kind, running: true, pending: false, task: kind === 'focus' ? (task == null ? null : String(task)) : (s.task == null ? null : s.task), endAt: at + minutes * MIN, total: minutes * MIN, remaining: 0, startedAt: at, segStart: at, active: 0, cap });
    s.title = s.task == null ? '' : (titleOf(s.task) || s.title || '');
    if (!o.auto) askPermission();
    await save(); changed(); nativeSync();
    if (cap) toast(cap);
  }
  async function enterPending(kind, task) {
    const s = S(), L = lens(task), m = kind === 'focus' ? L.focus : kind === 'short' ? L.short : L.long;
    Object.assign(s, { phase: kind, running: false, pending: true, endAt: 0, total: m * MIN, remaining: m * MIN, active: 0, segStart: 0, cap: '' });
  }
  async function afterPhase(kind, late, at) {
    const s = S(), c = CFG();
    const next = kind === 'focus' ? (s.cycle % c.every === 0 ? 'long' : 'short') : 'focus';
    const auto = !late && (kind === 'focus' ? c.autoBreak : c.autoFocus);
    if (auto) return begin(next, s.task, { auto: true, at: at || Date.now() });
    await enterPending(next, s.task); await save(); changed(); nativeSync();
  }
  async function complete(early) {
    const s = S(); if (s.phase === 'idle') return;
    const kind = s.phase, late = early ? 0 : Date.now() - s.endAt, task = s.task, end = early ? Date.now() : s.endAt;
    const sec = early ? Math.round(activeMs() / 1000) : Math.round(s.total / 1000);
    if (kind === 'focus') {
      addLog({ id: s.startedAt.toString(36) + '-' + kind, kind, task, title: titleFor(task), start: s.startedAt, end, sec, done: true, note: '', dev: devId });
      s.cycle = (s.cycle || 0) + 1;
      focusModeOff();
      const n = doneCount(task), est = prefs(task).est;
      if (task != null && CFG().progressFromEstimate && est > 0 && rowOfKey(task) >= 0) {
        const cur = Number(ROWS[rowOfKey(task)][colI('Progress %')]) || 0, p = Math.min(0.95, Math.round(n / est * 100) / 100);
        if (p > cur) updateTask(task, { 'Progress %': p });
      }
      const msg = (task != null ? titleFor(task) + ' \u00b7 ' : '') + (est ? n + ' of ' + est + ' done' : n + ' today so far');
      await afterPhase(kind, late > 90000, end);
      const nx = S();
      alertUser('Focus session finished', msg + (nx.running ? '. ' + LABEL[nx.phase] + ' started.' : '. Time for a ' + LABEL[nx.phase].toLowerCase() + '.'), 'po-end');
      if (est > 0 && n >= est && task != null) toast('All ' + est + ' planned pomodoros for this task are done. Mark it as done?');
    } else {
      await afterPhase(kind, late > 90000, end);
      const nx = S();
      alertUser(early ? 'Break ended' : 'Break is over', nx.running ? 'Next focus session started.' : 'Ready for the next focus session' + (nx.task != null ? ' on ' + titleFor(nx.task) : '') + '.', 'po-end');
    }
    mcache.t = 0;
  }
  function logPartial() {
    const s = S();
    if (s.phase !== 'focus' || s.pending) return;
    const sec = Math.round(activeMs() / 1000);
    if (sec >= 60) addLog({ id: s.startedAt.toString(36) + '-focus', kind: 'focus', task: s.task, title: titleFor(s.task), start: s.startedAt, end: Date.now(), sec, done: false, note: 'interrupted', dev: devId });
  }
  async function startFocus(task, o) {
    const s = S();
    if (s.running && s.phase === 'focus' && String(s.task) === String(task)) { openPanel(); return; }
    if (s.running && s.phase === 'focus') {
      if (!(await window.askConfirm('A focus session is running. Switch it to \u201c' + (titleOf(task) || 'no task') + '\u201d? The minutes so far will count for the new task.'))) return;
      s.task = task == null ? null : String(task); s.title = titleOf(task) || ''; await save(); changed(); nativeSync(); return;
    }
    if (s.phase === 'focus' && !s.running && !s.pending && task !== undefined && String(task) !== String(s.task)) logPartial();
    if (task === undefined) {
      if (s.phase === 'focus' && !s.running && !s.pending) return resume();
      if (s.pending && s.phase === 'focus') task = s.task;
      else { const sg = await suggest(); task = sg ? sg.key : null; if (sg && rowOfKey(sg.key) < 0) s.title = sg.title; }
    }
    return begin('focus', task, o);
  }
  async function pause() {
    const s = S(); if (!s.running) return;
    if (s.phase === 'focus' && CFG().strict) { toast('Strict mode is on: stop the session instead of pausing it.'); return; }
    s.active = activeMs(); s.remaining = Math.max(0, s.endAt - Date.now()); s.running = false; s.endAt = 0; s.segStart = 0;
    await save(); changed(); nativeSync();
  }
  async function resume() {
    const s = S(); if (s.running || s.phase === 'idle') return;
    if (s.pending) return begin(s.phase, s.task, { minutes: Math.round(s.total / MIN) || undefined });
    const now = Date.now(); s.segStart = now; s.endAt = now + s.remaining; s.running = true; s.remaining = 0;
    await save(); changed(); nativeSync();
  }
  async function toggle() { const s = S(); if (s.running) return pause(); if (s.phase === 'idle') return startFocus(); return resume(); }
  async function finish() { const s = S(); if (s.phase === 'idle' || s.pending) { if (s.pending) return begin(s.phase, s.task); return; } return complete(true); }
  async function stop() {
    const s = S(); if (s.phase === 'idle') return;
    if (s.phase === 'focus' && !s.pending) {
      if (CFG().strict && !(await window.askConfirm('Stop this focus session? It will be logged as interrupted.'))) return;
      logPartial();
    }
    const keep = { cycle: s.cycle, startedAt: s.startedAt };
    D.state = Object.assign(idleState(), keep); focusModeOff();
    await save(); changed(); nativeSync();
  }
  async function extend(min) {
    const s = S(); if (s.phase === 'idle') return;
    if (s.running) s.endAt += min * MIN; else s.remaining = (s.remaining || 0) + min * MIN;
    s.total += min * MIN; await save(); changed(); nativeSync();
  }
  async function setTask(key) { const s = S(); s.task = key == null || key === '' ? null : String(key); s.title = s.task == null ? '' : (titleOf(s.task) || ''); if (s.pending && s.phase === 'focus') await enterPending('focus', s.task); await save(); changed(); nativeSync(); }

  /* ---------- per-task settings ---------- */
  async function setPrefs(key, p) {
    const cur = Object.assign({}, D.tasks[key] || {});
    ['est', 'focus', 'brk'].forEach((k) => { if (p[k] === undefined) return; const n = Math.round(Number(p[k])); if (!n || n < 1) delete cur[k]; else cur[k] = k === 'est' ? Math.min(99, n) : Math.min(180, n); });
    if (Object.keys(cur).length) D.tasks[key] = cur; else delete D.tasks[key];
    if (p.est !== undefined && cur.est && CFG().estToPlanner && window.planner && planner.setDuration && rowOfKey(key) >= 0) {
      planner.setDuration(key, cur.est * lens(key).focus);
      toast('Planner time for this task set to ' + fmtMin(cur.est * lens(key).focus * 60) + ' (' + cur.est + ' \u00d7 ' + lens(key).focus + ' min).');
    }
    await save(); changed();
  }

  /* ---------- statistics ---------- */

  /* ---------- time report: hours per topic / project / task, per week ---------- */
  const rep = { by: 'Topic', span: '8' };
  function weekStart(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
  const hrs = (sec) => (sec / 3600).toFixed(1);
  function groupOf(e) {
    const i = e.task == null || e.task === '' ? -1 : rowOfKey(e.task);
    if (rep.by === 'Task') return e.task == null || e.task === '' ? '(no task)' : '#' + e.task + ' ' + (e.title || titleOf(e.task) || '');
    if (i < 0) return '(no task)';
    const c = colI(rep.by);
    return (c >= 0 && ROWS[i][c]) ? String(ROWS[i][c]) : '(none)';
  }
  function reportData() {
    const f = D.log.filter((e) => e.kind === 'focus' && (e.sec || 0) > 0);
    const nowW = weekStart(Date.now()), n = rep.span === 'all' ? 0 : Number(rep.span);
    const from = n ? nowW - (n - 1) * 7 * 86400000 : 0;
    const list = f.filter((e) => e.start >= from);
    const weeks = [];
    if (n) for (let i = 0; i < n; i++) weeks.push(from + i * 7 * 86400000);
    else { const ws = Array.from(new Set(list.map((e) => weekStart(e.start)))).sort((a, b) => a - b); ws.forEach((w) => weeks.push(w)); }
    const g = {};
    list.forEach((e) => { const k = groupOf(e), w = weekStart(e.start); const o = g[k] || (g[k] = { name: k, total: 0, byWeek: {} }); o.total += e.sec; o.byWeek[w] = (o.byWeek[w] || 0) + e.sec; });
    const rows = Object.keys(g).map((k) => g[k]).sort((a, b) => b.total - a.total);
    const wk = weeks.map((w) => ({ w, sec: rows.reduce((a, r) => a + (r.byWeek[w] || 0), 0) }));
    return { rows, weeks, wk, total: rows.reduce((a, r) => a + r.total, 0), list };
  }
  function reportHtml() {
    const r = reportData(), mx = Math.max(1, ...r.wk.map((x) => x.sec));
    const sel = (k, opts) => '<select data-rep="' + k + '">' + opts.map(([v, l]) => '<option value="' + v + '"' + (rep[k] === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
    const wl = (w) => new Date(w).toLocaleDateString([], { day: 'numeric', month: 'short' });
    const head = '<div class="po-row" style="gap:10px;flex-wrap:wrap;align-items:center"><label>Group by ' + sel('by', [['Topic', 'Topic'], ['Project', 'Project'], ['Task', 'Task']]) + '</label><label>Period ' + sel('span', [['4', 'Last 4 weeks'], ['8', 'Last 8 weeks'], ['12', 'Last 12 weeks'], ['26', 'Last 26 weeks'], ['all', 'Everything']]) + '</label><button class="btn" data-po="repcsv" type="button">Export CSV</button></div>';
    if (!r.rows.length) return '<div class="po-stats">' + head + '<div class="po-hint" style="margin-top:12px">No focus time logged in this period yet. Finish a focus session and it will appear here.</div></div>';
    const bars = '<div class="po-bars">' + r.wk.map((x) => '<div class="po-bar" title="' + hrs(x.sec) + ' h"><span class="po-bv">' + hrs(x.sec) + '</span><i style="height:' + Math.round(x.sec / mx * 100) + '%"></i><span class="po-bl">' + wl(x.w) + '</span></div>').join('') + '</div>';
    const shown = r.weeks.slice(-8);
    const tbl = '<div style="overflow-x:auto"><table class="po-tbl"><tr><th>' + rep.by + '</th>' + shown.map((w) => '<th>' + wl(w) + '</th>').join('') + '<th>Total h</th></tr>' +
      r.rows.map((x) => '<tr><td>' + esc(x.name) + '</td>' + shown.map((w) => '<td>' + (x.byWeek[w] ? hrs(x.byWeek[w]) : '') + '</td>').join('') + '<td><b>' + hrs(x.total) + '</b></td></tr>').join('') +
      '<tr><td><b>All</b></td>' + shown.map((w) => '<td><b>' + hrs((r.wk.find((q) => q.w === w) || { sec: 0 }).sec) + '</b></td>').join('') + '<td><b>' + hrs(r.total) + '</b></td></tr></table></div>' + (r.weeks.length > 8 ? '<div class="po-hint">The table shows the last 8 weeks; the CSV has all of them.</div>' : '');
    return '<div class="po-stats">' + head + '<div class="po-kpis" style="margin-top:12px"><div><b>' + hrs(r.total) + ' h</b><span>focused in this period</span></div><div><b>' + r.rows.length + '</b><span>' + rep.by.toLowerCase() + (r.rows.length === 1 ? '' : 's') + '</span></div><div><b>' + hrs(r.total / Math.max(1, r.weeks.length)) + ' h</b><span>average per week</span></div></div><h4>Hours per week</h4>' + bars + '<h4>Hours per ' + rep.by.toLowerCase() + '</h4>' + tbl + '</div>';
  }
  function exportReportCsv() {
    const r = reportData(), q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = ['Week start,' + rep.by + ',Hours,Sessions'];
    const cnt = {};
    r.list.forEach((e) => { const k = weekStart(e.start) + '|' + groupOf(e); cnt[k] = (cnt[k] || 0) + 1; });
    r.rows.forEach((x) => r.weeks.forEach((w) => { if (x.byWeek[w]) lines.push([new Date(w).toISOString().slice(0, 10), q(x.name), (x.byWeek[w] / 3600).toFixed(2), cnt[w + '|' + x.name] || 0].join(',')); }));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'focus_time_report_' + new Date().toISOString().slice(0, 10) + '.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function stats() {
    const f = D.log.filter((e) => e.kind === 'focus'), now = Date.now(), today = dayKey(now);
    const days = {}; f.forEach((e) => { const k = dayKey(e.start); const d = days[k] || (days[k] = { n: 0, sec: 0 }); if (e.done) d.n++; d.sec += e.sec || 0; });
    const week = []; for (let i = 6; i >= 0; i--) { const k = dayKey(now - i * 86400000); week.push({ k, label: new Date(now - i * 86400000).toLocaleDateString([], { weekday: 'short' }), n: (days[k] || {}).n || 0, sec: (days[k] || {}).sec || 0 }); }
    let streak = 0; for (let i = (days[today] && days[today].n) ? 0 : 1; i < 400; i++) { const k = dayKey(now - i * 86400000); if (days[k] && days[k].n) streak++; else break; }
    const per = {}; const cut = now - 7 * 86400000;
    f.forEach((e) => { const k = e.task == null ? '' : String(e.task); const p = per[k] || (per[k] = { key: k, title: e.title || (k ? 'Task ' + k : 'No task'), week: 0, total: 0, n: 0 }); p.total += e.sec || 0; if (e.start >= cut) p.week += e.sec || 0; if (e.done) p.n++; if (titleOf(k)) p.title = titleOf(k); });
    return { today: days[today] || { n: 0, sec: 0 }, week, weekN: week.reduce((a, d) => a + d.n, 0), weekSec: week.reduce((a, d) => a + d.sec, 0), streak, best: Math.max(0, ...Object.keys(days).map((k) => days[k].n)), tasks: Object.keys(per).map((k) => per[k]).sort((a, b) => b.week - a.week || b.total - a.total).slice(0, 8) };
  }

  /* ---------- UI: chip, widget, badges ---------- */
  let baseTitle = null;
  function ringSvg(frac, size, sw) {
    const r = (size - sw) / 2, c = 2 * Math.PI * r;
    return '<svg class="po-ring" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '"><circle class="po-ring-bg" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" stroke-width="' + sw + '"/><circle class="po-ring-fg" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" stroke-width="' + sw + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - frac)).toFixed(1) + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/></svg>';
  }
  const fracDone = () => { const s = S(); return s.total ? Math.min(1, Math.max(0, 1 - remainingMs() / s.total)) : 0; };
  const dots = () => { const c = CFG(), n = (S().cycle || 0) % c.every, full = S().phase === 'focus' && S().running ? n : n; let h = ''; for (let i = 0; i < c.every; i++) h += i < full ? '\u25cf' : '\u25cb'; return h; };

  function ensureChip() {
    const bar = $('#tabBar'); if (!bar || $('#poChip')) return;
    const b = document.createElement('button'); b.id = 'poChip'; b.className = 'po-chip'; b.type = 'button'; b.title = 'Pomodoro focus timer (Alt+P starts or pauses)';
    b.onclick = () => openPanel();
    const sy = $('#syncChip'); if (sy) bar.insertBefore(b, sy); else bar.appendChild(b);
  }
  function widgetEl() {
    let w = $('#poWidget'); if (w) return w;
    w = document.createElement('div'); w.id = 'poWidget'; w.className = 'po-widget'; w.setAttribute('role', 'timer'); w.setAttribute('aria-label', 'Pomodoro timer');
    w.innerHTML = '<div class="po-w-head" data-drag><span class="po-w-phase"></span><span class="po-w-dots"></span><span class="po-w-sp"></span><button data-po="min" title="Collapse">\u2013</button><button data-po="open" title="Open the focus panel">\u2922</button></div>' +
      '<div class="po-w-main"><span class="po-w-ring"></span><span class="po-w-time"></span></div><div class="po-w-task"></div><div class="po-w-cap"></div>' +
      '<div class="po-w-ctl"><button data-po="toggle" title="Start / pause (Alt+P)"></button><button data-po="finish" title="Finish now">\u2713</button><button data-po="stop" title="Stop">\u23f9</button><button data-po="more" title="Add 5 minutes">+5</button></div>';
    document.body.appendChild(w);
    w.addEventListener('click', (e) => {
      const b = e.target.closest('[data-po]'); if (!b) { if (ui.collapsed) { ui.collapsed = false; saveUI(); paintWidget(); } return; }
      ({ min: () => { ui.collapsed = true; saveUI(); paintWidget(); }, open: () => openPanel(), toggle, finish, stop, more: () => extend(5) }[b.dataset.po] || (() => {}))();
    });
    let drag = null;
    w.addEventListener('pointerdown', (e) => {
      const h = e.target.closest('[data-drag]') || (ui.collapsed && !e.target.closest('button') ? w : null); if (!h || e.target.closest('button')) return;
      const r = w.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false }; w.setPointerCapture(e.pointerId);
    });
    w.addEventListener('pointermove', (e) => { if (!drag) return; drag.moved = true; const x = Math.min(innerWidth - 60, Math.max(0, e.clientX - drag.dx)), y = Math.min(innerHeight - 40, Math.max(0, e.clientY - drag.dy)); ui.x = x; ui.y = y; w.style.left = x + 'px'; w.style.top = y + 'px'; w.style.right = 'auto'; w.style.bottom = 'auto'; });
    w.addEventListener('pointerup', (e) => { if (drag) { try { w.releasePointerCapture(e.pointerId); } catch (x) { /* ignore */ } if (drag.moved) saveUI(); drag = null; } });
    return w;
  }
  function paintWidget() {
    const s = S(), show = !$('#poPanel') && (ui.widget === 'always' || (ui.widget === 'auto' && s.phase !== 'idle'));
    const w = widgetEl(); w.style.display = show ? '' : 'none'; if (!show) return;
    w.dataset.phase = s.phase; w.classList.toggle('collapsed', !!ui.collapsed); w.classList.toggle('paused', !s.running && s.phase !== 'idle' && !s.pending);
    if (ui.x != null) { w.style.left = Math.min(ui.x, innerWidth - 60) + 'px'; w.style.top = Math.min(ui.y, innerHeight - 40) + 'px'; w.style.right = 'auto'; w.style.bottom = 'auto'; }
    $('.po-w-phase', w).textContent = '\ud83c\udf45 ' + (s.pending ? 'Next: ' : '') + LABEL[s.phase];
    $('.po-w-dots', w).textContent = dots();
    $('.po-w-task', w).textContent = s.task != null ? titleFor(s.task) : (s.phase === 'idle' ? 'No task selected' : 'Free focus');
    $('.po-w-cap', w).textContent = s.cap || '';
    $('.po-w-ring', w).innerHTML = ringSvg(fracDone(), 64, 6);
    const tb = $('[data-po="toggle"]', w); tb.textContent = s.running ? '\u23f8' : '\u25b6'; tb.title = s.running ? 'Pause (Alt+P)' : (s.pending || s.phase === 'idle' ? 'Start (Alt+P)' : 'Resume (Alt+P)');
    paintLive();
  }
  function paintLive() {
    const s = S(), t = s.phase === 'idle' ? '--:--' : mmss(remainingMs());
    const w = $('#poWidget'); if (w && w.style.display !== 'none') { $('.po-w-time', w).textContent = t; const fg = $('.po-ring-fg', w); if (fg) { const c = +fg.getAttribute('stroke-dasharray'); fg.setAttribute('stroke-dashoffset', (c * (1 - fracDone())).toFixed(1)); } }
    const chip = $('#poChip');
    if (chip) { chip.innerHTML = '<span class="po-ic">\ud83c\udf45</span> <span class="po-t">' + (s.phase === 'idle' ? 'Focus' : t) + '</span>'; chip.classList.toggle('on', s.phase !== 'idle'); chip.dataset.phase = s.phase; }
    if (CFG().titleTimer) {
      if (baseTitle == null) baseTitle = document.title.replace(/^\ud83c\udf45 [\d:]+ \u00b7 /, '');
      document.title = s.phase !== 'idle' && s.running ? '\ud83c\udf45 ' + t + ' \u00b7 ' + (s.task != null ? titleFor(s.task) : LABEL[s.phase]) : baseTitle;
    } else if (baseTitle != null) { document.title = baseTitle; }
    $$('.po-badge.live').forEach((b) => { b.textContent = '\ud83c\udf45 ' + t; });
    const big = $('#poBig'); if (big) { big.textContent = t; const fg = $('#poBigRing .po-ring-fg'); if (fg) { const c = +fg.getAttribute('stroke-dasharray'); fg.setAttribute('stroke-dashoffset', (c * (1 - fracDone())).toFixed(1)); } }
  }
  function badgeText(key) {
    const s = S(), n = doneCount(key), est = prefs(key).est;
    return s.phase === 'focus' && s.running && String(s.task) === String(key) ? '\ud83c\udf45 ' + mmss(remainingMs()) : '\ud83c\udf45 ' + n + (est ? '/' + est : '');
  }
  function badgeHtml(key) {
    const s = S(), live = s.phase === 'focus' && s.running && String(s.task) === String(key);
    return '<span class="po-badge' + (live ? ' live' : '') + '" data-po-key="' + esc(key) + '" title="Start a focus session on this task (right-click the row for more)">' + badgeText(key) + '</span>';
  }
  function refreshBadges() { $$('.po-badge[data-po-key]').forEach((b) => { const k = b.dataset.poKey, s = S(), live = s.phase === 'focus' && s.running && String(s.task) === String(k); b.classList.toggle('live', live); b.textContent = badgeText(k); }); }

  /* ---------- desktop integration ---------- */
  function snapshot() { const s = S(), c = CFG(); return { phase: s.phase, running: s.running, pending: s.pending, title: s.task != null ? titleFor(s.task) : '', endAt: s.endAt, remaining: s.remaining, total: s.total, cycle: s.cycle || 0, every: c.every, label: LABEL[s.phase], done: stats().today.n, goal: c.goal }; }
  function pushDesktop() { if (window.desktop && desktop.pomo && desktop.pomo.update) { try { desktop.pomo.update(snapshot()); } catch (e) { /* ignore */ } } }

  /* ---------- state change fan-out ---------- */
  function changed() {
    ticker(S().running);
    paintWidget(); paintLive(); refreshBadges(); pushDesktop();
    if ($('#poPanel')) renderPanel();
  }
  let lastSecond = 0;
  function tick() {
    const s = S(); if (s.phase === 'idle') { ticker(false); return; }
    if (s.running && Date.now() >= s.endAt) { if (!tick.busy) { tick.busy = true; complete(false).finally(() => { tick.busy = false; }); } return; }
    const sec = Math.floor(Date.now() / 1000); if (sec === lastSecond) return; lastSecond = sec;
    paintLive();
    if (s.running && s.phase === 'focus' && CFG().meetingWarn > 0 && sec % 10 === 0) {
      nextMeeting().then((m) => { if (m && m.s - Date.now() <= CFG().meetingWarn * MIN && m.s > Date.now() && warned !== m.s) { warned = m.s; alertUser('Meeting soon', '\u201c' + m.title + '\u201d starts at ' + hhmm(m.s) + ' (in ' + Math.max(1, Math.round((m.s - Date.now()) / MIN)) + ' min)', 'po-meet'); } });
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { tick(); paintWidget(); } });

  /* ---------- panel ---------- */
  const FIELDS = [
    { g: 'Session lengths' },
    { k: 'focus', l: 'Focus (minutes)', t: 'num', min: 1, max: 180 }, { k: 'short', l: 'Short break (minutes)', t: 'num', min: 1, max: 60 },
    { k: 'long', l: 'Long break (minutes)', t: 'num', min: 1, max: 120 }, { k: 'every', l: 'Focus sessions before a long break', t: 'num', min: 2, max: 12 },
    { k: 'goal', l: 'Daily goal (pomodoros)', t: 'num', min: 1, max: 30 },
    { g: 'Flow' },
    { k: 'autoBreak', l: 'Start the break automatically', t: 'bool' }, { k: 'autoFocus', l: 'Start the next focus session automatically after a break', t: 'bool' },
    { k: 'strict', l: 'Strict mode: no pausing during focus', t: 'bool' },
    { k: 'pickNext', l: 'When I start without choosing a task', t: 'sel', o: [['planner', 'Use what the planner has for now'], ['due', 'Use the most urgent open task'], ['none', 'Start without a task']] },
    { g: 'Alerts' },
    { k: 'notify', l: 'System notifications', t: 'bool' }, { k: 'sound', l: 'Sound', t: 'bool' },
    { k: 'tone', l: 'Tone', t: 'sel', o: [['bell', 'Bell'], ['chime', 'Chime'], ['digital', 'Digital'], ['wood', 'Wood'], ['soft', 'Soft']] },
    { k: 'volume', l: 'Volume', t: 'range' }, { k: 'vibrate', l: 'Vibrate (phone)', t: 'bool' }, { k: 'titleTimer', l: 'Show the countdown in the window title', t: 'bool' },
    { k: 'meetingWarn', l: 'Warn me before a meeting (minutes, 0 = off)', t: 'num', min: 0, max: 30 },
    { g: 'Tasks and planner' },
    { k: 'logToTask', l: 'Count focus minutes in the task\u2019s time total', t: 'bool' }, { k: 'markInProgress', l: 'Move a \u201cNot Started\u201d task to \u201cIn Progress\u201d when a session starts', t: 'bool' },
    { k: 'progressFromEstimate', l: 'Set progress % from finished pomodoros vs the task\u2019s estimate', t: 'bool' },
    { k: 'estToPlanner', l: 'Set the planner duration when I enter an estimate (estimate \u00d7 session length)', t: 'bool' },
    { k: 'fitMeetings', l: 'Shorten a session so it ends before my next meeting', t: 'bool' }, { k: 'focusMode', l: 'Switch on Focus Mode during focus sessions', t: 'bool' },
    { g: 'Devices' },
    { k: 'share', l: 'Share the running timer with my other devices (needs Sync)', t: 'bool' }
  ];
  let panelTab = 'timer', panelTask = null;
  function openPanel(tab) {
    if (tab) panelTab = tab;
    let ov = $('#poPanel'); if (!ov) { ov = document.createElement('div'); ov.id = 'poPanel'; ov.className = 'modal-overlay active'; ov.innerHTML = '<div class="modal po-modal" style="max-width:760px"></div>'; document.body.appendChild(ov); wirePanel(ov); }
    renderPanel(); paintWidget();
  }
  function closePanel() { const ov = $('#poPanel'); if (ov) ov.remove(); paintWidget(); }
  function taskOptions(sel) {
    const open = openTasks(); let h = '<option value="">No task (free focus)</option>';
    const s = S(); if (s.task != null && !open.some((t) => t.key === String(s.task)) && rowOfKey(s.task) < 0) h += '<option value="' + esc(s.task) + '" selected>' + esc(s.title || 'Task ' + s.task) + '</option>';
    h += open.map((t) => '<option value="' + esc(t.key) + '"' + (String(sel) === t.key ? ' selected' : '') + '>#' + esc(t.key) + ' ' + esc(t.title.slice(0, 70)) + (t.due ? ' (due ' + t.due + ')' : '') + '</option>').join('');
    return h;
  }
  async function renderPanel() {
    const ov = $('#poPanel'); if (!ov) return;
    const m = $('.po-modal', ov), s = S(), c = CFG(), st = stats(), key = panelTask != null ? panelTask : (s.task != null ? s.task : null);
    const tabs = [['timer', 'Timer'], ['stats', 'Stats'], ['report', 'Report'], ['history', 'History'], ['settings', 'Settings']];
    let body = '';
    if (panelTab === 'timer') {
      const p = prefs(key), L = lens(key), n = key != null ? doneCount(key) : 0, sec = key != null ? secondsFor(key) : 0;
      const nm = await nextMeeting();
      body = '<div class="po-timer"><div id="poBigRing" class="po-bigring">' + ringSvg(fracDone(), 190, 10) + '<div class="po-bigtxt"><div id="poBig" class="po-big">' + (s.phase === 'idle' ? '--:--' : mmss(remainingMs())) + '</div><div class="po-ph">' + (s.pending ? 'Next: ' : '') + LABEL[s.phase] + '</div><div class="po-dots">' + dots() + '</div></div></div>' +
        '<div class="po-side"><label class="po-lab">Task<select id="poTask">' + taskOptions(key) + '</select></label>' +
        '<div class="po-ctl"><button class="btn primary" data-po="toggle">' + (s.running ? '\u23f8 Pause' : (s.phase === 'idle' || s.pending ? '\u25b6 Start ' + (s.phase === 'idle' ? 'focus' : LABEL[s.phase].toLowerCase()) : '\u25b6 Resume')) + '</button><button class="btn" data-po="finish" ' + (s.phase === 'idle' ? 'disabled' : '') + '>\u2713 Finish</button><button class="btn" data-po="stop" ' + (s.phase === 'idle' ? 'disabled' : '') + '>\u23f9 Stop</button><button class="btn" data-po="more" ' + (s.phase === 'idle' ? 'disabled' : '') + '>+5 min</button></div>' +
        (s.cap ? '<div class="po-hint">' + esc(s.cap) + '</div>' : '') +
        (nm ? '<div class="po-hint">\ud83d\udcc5 Next meeting: ' + esc(nm.title) + ' at ' + hhmm(nm.s) + ' (in ' + Math.max(1, Math.round((nm.s - Date.now()) / MIN)) + ' min)</div>' : '') +
        '<div class="po-today"><b>Today</b> ' + st.today.n + ' / ' + c.goal + ' \ud83c\udf45 \u00b7 ' + fmtMin(st.today.sec) + ' focused \u00b7 streak ' + st.streak + ' day' + (st.streak === 1 ? '' : 's') + '</div></div></div>' +
        (key != null && rowOfKey(key) >= 0 ? '<div class="po-card"><h4>This task</h4><div class="po-hint">' + n + ' finished' + (p.est ? ' of ' + p.est + ' planned' : '') + ' \u00b7 ' + fmtMin(sec) + ' focused so far</div><div class="po-row"><label>Estimate (\ud83c\udf45)<input id="poEst" type="number" min="0" max="99" value="' + (p.est || '') + '" placeholder="\u2013"></label><label>Focus (min)<input id="poTF" type="number" min="0" max="180" value="' + (p.focus || '') + '" placeholder="' + c.focus + '"></label><label>Break (min)<input id="poTB" type="number" min="0" max="60" value="' + (p.brk || '') + '" placeholder="' + c.short + '"></label><button class="btn" data-po="saveTask">Save</button></div><div class="po-hint">Blank uses the default. With an estimate the planner can reserve ' + (p.est ? fmtMin(p.est * L.focus * 60) : 'estimate \u00d7 ' + L.focus + ' min') + ' for this task.</div></div>' : '');
    } else if (panelTab === 'report') {
      body = reportHtml();
    } else if (panelTab === 'stats') {
      const mx = Math.max(1, ...st.week.map((d) => d.n));
      body = '<div class="po-stats"><div class="po-kpis"><div><b>' + st.today.n + '</b><span>today (goal ' + c.goal + ')</span></div><div><b>' + st.weekN + '</b><span>last 7 days</span></div><div><b>' + fmtMin(st.weekSec) + '</b><span>focused this week</span></div><div><b>' + st.streak + '</b><span>day streak</span></div><div><b>' + st.best + '</b><span>best day</span></div></div>' +
        '<div class="po-bars">' + st.week.map((d) => '<div class="po-bar" title="' + d.n + ' pomodoros, ' + fmtMin(d.sec) + '"><span class="po-bv">' + d.n + '</span><i style="height:' + Math.round(d.n / mx * 100) + '%"' + (d.n >= c.goal ? ' class="hit"' : '') + '></i><span class="po-bl">' + esc(d.label) + '</span></div>').join('') + '</div>' +
        '<h4>Where the time went</h4><table class="po-tbl"><tr><th>Task</th><th>This week</th><th>Total</th><th>\ud83c\udf45</th></tr>' + (st.tasks.length ? st.tasks.map((t) => '<tr><td>' + (t.key ? '#' + esc(t.key) + ' ' : '') + esc(t.title) + '</td><td>' + fmtMin(t.week) + '</td><td>' + fmtMin(t.total) + '</td><td>' + t.n + '</td></tr>').join('') : '<tr><td colspan="4" class="po-hint">No sessions yet.</td></tr>') + '</table></div>';
    } else if (panelTab === 'history') {
      const rows = D.log.slice().reverse().slice(0, 80);
      body = '<div class="po-hist">' + (rows.length ? '<table class="po-tbl"><tr><th>When</th><th>Task</th><th>Length</th><th>Note</th><th></th></tr>' + rows.map((e) => '<tr><td>' + new Date(e.start).toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + hhmm(e.start) + '</td><td>' + (e.task != null ? '#' + esc(e.task) + ' ' : '') + esc(titleOf(e.task) || e.title || 'Free focus') + '</td><td>' + Math.round((e.sec || 0) / 60) + ' min' + (e.done ? '' : ' (stopped)') + '</td><td><span class="po-note" data-po="note" data-id="' + esc(e.id) + '" title="Edit note">' + esc(e.note || '\u270e') + '</span></td><td><button class="po-x" data-po="del" data-id="' + esc(e.id) + '" title="Delete">\u00d7</button></td></tr>').join('') + '</table>' : '<div class="po-hint">Finished sessions appear here.</div>') + '</div>';
    } else {
      let grp = false;
      body = '<div class="po-set">' + FIELDS.map((f) => {
        if (f.g) { const h = (grp ? '</div>' : '') + '<h4>' + esc(f.g) + '</h4><div class="po-grid">'; grp = true; return h; }
        const v = c[f.k];
        if (f.t === 'bool') return '<label class="po-cb"><input type="checkbox" data-set="' + f.k + '"' + (v ? ' checked' : '') + '> ' + esc(f.l) + '</label>';
        if (f.t === 'num') return '<label>' + esc(f.l) + '<input type="number" data-set="' + f.k + '" min="' + f.min + '" max="' + f.max + '" value="' + v + '"></label>';
        if (f.t === 'range') return '<label>' + esc(f.l) + '<span class="po-inl"><input type="range" data-set="' + f.k + '" min="0" max="1" step="0.05" value="' + v + '"><button class="btn" data-po="test" type="button">Test</button></span></label>';
        return '<label>' + esc(f.l) + '<select data-set="' + f.k + '">' + f.o.map(([val, lab]) => '<option value="' + val + '"' + (v === val ? ' selected' : '') + '>' + esc(lab) + '</option>').join('') + '</select></label>';
      }).join('') + '</div><h4>This device</h4><div class="po-grid"><label>Floating timer<select data-ui="widget"><option value="auto"' + (ui.widget === 'auto' ? ' selected' : '') + '>Show while a session is active</option><option value="always"' + (ui.widget === 'always' ? ' selected' : '') + '>Always show</option><option value="never"' + (ui.widget === 'never' ? ' selected' : '') + '>Never show</option></select></label><label class="po-cb"><input type="checkbox" data-ui="quietRemote"' + (ui.quietRemote ? ' checked' : '') + '> Stay quiet for sessions started on another device</label></div>' +
        '<div class="po-row"><button class="btn" data-po="perm">Enable notifications</button>' + (window.desktop && desktop.pomo ? '<button class="btn" data-po="pop">Pop out mini timer</button>' : '') + '<button class="btn" data-po="reset">Restore defaults</button></div><div class="po-hint" id="poPerm">' + permText() + '</div></div>';
    }
    m.innerHTML = '<div class="po-head"><h3>\ud83c\udf45 Focus</h3><button class="po-x" data-po="close" title="Close">\u00d7</button></div><div class="po-tabs">' + tabs.map(([k, l]) => '<button data-tab="' + k + '" class="' + (panelTab === k ? 'on' : '') + '">' + l + '</button>').join('') + '</div><div class="po-body">' + body + '</div>';
  }
  const permText = () => (nativeLN() ? 'Android notifications are scheduled for the end of each session, even when the app is closed.' : !('Notification' in window) ? 'This browser has no system notifications; banner and sound still work.' : 'Notifications: ' + Notification.permission + '.');
  function wirePanel(ov) {
    ov.addEventListener('click', async (e) => {
      if (e.target === ov) { closePanel(); return; }
      const tb = e.target.closest('[data-tab]'); if (tb) { panelTab = tb.dataset.tab; renderPanel(); return; }
      const b = e.target.closest('[data-po]'); if (!b) return; const a = b.dataset.po;
      if (a === 'close') closePanel();
      else if (a === 'toggle') { if (S().phase === 'idle') { const sel = $('#poTask'); await startFocus(sel && sel.value !== '' ? sel.value : null); } else await toggle(); }
      else if (a === 'finish') finish(); else if (a === 'stop') stop(); else if (a === 'more') extend(5);
      else if (a === 'saveTask') { const key = panelTask != null ? panelTask : S().task; if (key != null) { await setPrefs(String(key), { est: $('#poEst').value, focus: $('#poTF').value, brk: $('#poTB').value }); toast('Task settings saved.'); } }
      else if (a === 'repcsv') exportReportCsv();
      else if (a === 'test') playTone(CFG().tone, CFG().volume);
      else if (a === 'perm') { await askPermission(); $('#poPerm').textContent = permText(); }
      else if (a === 'pop') { try { desktop.pomo.widget(true); } catch (x) { /* ignore */ } }
      else if (a === 'reset') { if (await window.askConfirm('Restore all Pomodoro settings to their defaults? Your history stays.')) { D.settings = Object.assign({}, DEF); await save(); renderPanel(); } }
      else if (a === 'del') { D.log = D.log.filter((x) => x.id !== b.dataset.id); await save(); renderPanel(); }
      else if (a === 'note') { const en = D.log.find((x) => x.id === b.dataset.id); if (en) { const v = window.askText ? await window.askText('Note for this session', en.note || '', { title: 'Session note' }) : prompt('Note for this session', en.note || ''); if (v !== null) { en.note = v.slice(0, 200); await save(); renderPanel(); } } }
    });
    ov.addEventListener('change', async (e) => {
      const t = e.target;
      if (t.dataset.rep) { rep[t.dataset.rep] = t.value; renderPanel(); return; }
      if (t.id === 'poTask') { panelTask = t.value === '' ? null : t.value; if (S().phase === 'idle' || S().pending) await setTask(panelTask); else if (panelTask !== S().task) { if (S().phase === 'focus') await startFocus(panelTask); else await setTask(panelTask); } renderPanel(); return; }
      if (t.dataset.ui) { ui[t.dataset.ui] = t.type === 'checkbox' ? t.checked : t.value; saveUI(); paintWidget(); return; }
      const k = t.dataset.set; if (!k) return;
      const f = FIELDS.find((x) => x.k === k); let v = t.type === 'checkbox' ? t.checked : t.type === 'number' || t.type === 'range' ? Number(t.value) : t.value;
      if (f && f.t === 'num') v = Math.min(f.max, Math.max(f.min, Math.round(v) || f.min));
      D.settings[k] = v; await save();
      if (S().pending && ['focus', 'short', 'long'].includes(k)) { await enterPending(S().phase, S().task); await save(); }
      if (k === 'notify' || k === 'every') nativeSync();
      changed();
    });
    ov.addEventListener('input', (e) => { const t = e.target; if (t.type === 'range' && t.dataset.set) { D.settings[t.dataset.set] = Number(t.value); } });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#poPanel')) { closePanel(); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'p' || e.key === 'P')) {
      const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !a.closest('#poPanel')) return;
      e.preventDefault(); toggle();
    }
  });

  /* ---------- clicks on task badges ---------- */
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.po-badge[data-po-key]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (e.shiftKey) { panelTask = b.dataset.poKey; openPanel('timer'); return; }
    startFocus(b.dataset.poKey);
  }, true);

  /* ---------- context menu entries ---------- */
  function menuItems(key, mi, SEP) {
    const s = S(), live = s.phase === 'focus' && s.running && String(s.task) === String(key), out = [];
    out.push(mi(live ? 'Pause focus session' : 'Start focus session', () => (live ? pause() : startFocus(key)), { icon: 'hist', hint: 'Alt+P' }));
    out.push(mi('Focus estimate', null, { children: [1, 2, 3, 4, 6, 8, 10, 12].map((n) => mi(n + ' \ud83c\udf45 (' + fmtMin(n * lens(key).focus * 60) + ')', () => setPrefs(String(key), { est: n }), { checked: prefs(key).est === n })).concat([SEP, mi('Clear estimate', () => setPrefs(String(key), { est: 0 }))]) }));
    out.push(mi('Focus panel\u2026', () => { panelTask = String(key); openPanel('timer'); }));
    return out;
  }

  /* ---------- console / API ---------- */
  function findTask(q) {
    q = String(q || '').trim().replace(/^#/, ''); if (!q) return null;
    const open = openTasks(); const byKey = open.find((t) => t.key === q); if (byKey) return byKey;
    const low = q.toLowerCase(); return open.find((t) => t.title.toLowerCase().includes(low)) || null;
  }
  async function command(arg) {
    const [cmd, ...rest] = String(arg || '').trim().split(/\s+/), tail = rest.join(' '), out = [], s = S();
    const line = (t) => out.push(t);
    switch ((cmd || 'status').toLowerCase()) {
      case 'focus': case 'short': case 'long': {
        const k = cmd.toLowerCase();
        if (/^\d+$/.test(tail)) { D.settings[k] = Math.min(k === 'focus' ? 180 : 120, Math.max(1, +tail)); await save(); changed(); line(LABEL[k] + ' length set to ' + D.settings[k] + ' min.'); break; }
        if (k !== 'focus') { line('Use: /pomo ' + k + ' <minutes>'); break; }
      }
      // falls through: "/pomo focus" and "/pomo focus <task>" start a session
      case 'start': case 'go': {
        if (tail) { const t = findTask(tail); if (!t) { line('No open task matches \u201c' + tail + '\u201d.'); break; } await startFocus(t.key); line('Focus started on #' + t.key + ' ' + t.title + '.'); }
        else { await startFocus(); line(S().running ? 'Focus started' + (S().task != null ? ' on ' + titleFor(S().task) : '') + '.' : 'Ready.'); }
        break;
      }
      case 'pause': await pause(); line('Paused.'); break;
      case 'resume': await resume(); line('Resumed.'); break;
      case 'toggle': await toggle(); line(S().running ? 'Running.' : 'Paused.'); break;
      case 'skip': case 'finish': case 'done': await finish(); line('Done: ' + LABEL[S().phase] + (S().running ? ' running.' : ' ready.')); break;
      case 'stop': case 'cancel': await stop(); line('Stopped.'); break;
      case 'break': await begin(s.cycle && s.cycle % CFG().every === 0 ? 'long' : 'short', s.task); line('Break started.'); break;
      case 'est': { const m = /^(\d+)\s*(.*)$/.exec(tail); if (!m) { line('Use: /pomo est <number> <task #|words>'); break; } const t = m[2] ? findTask(m[2]) : (s.task != null ? { key: s.task, title: titleFor(s.task) } : null); if (!t) { line('Which task? /pomo est 4 <task #|words>'); break; } await setPrefs(String(t.key), { est: +m[1] }); line('Estimate for #' + t.key + ' set to ' + m[1] + ' \ud83c\udf45.'); break; }
      case 'stats': { const st = stats(); line('Today ' + st.today.n + '/' + CFG().goal + ' \ud83c\udf45 (' + fmtMin(st.today.sec) + '), last 7 days ' + st.weekN + ' (' + fmtMin(st.weekSec) + '), streak ' + st.streak + ' day(s).'); st.tasks.slice(0, 3).forEach((t) => line('  ' + (t.key ? '#' + t.key + ' ' : '') + t.title + ': ' + fmtMin(t.week) + ' this week')); break; }
      case 'settings': case 'panel': case 'open': openPanel(cmd.toLowerCase() === 'settings' ? 'settings' : 'timer'); line('Opened the focus panel.'); break;
      case 'status': default:
        if (s.phase === 'idle') { const st = stats(); line('No session running. Today ' + st.today.n + '/' + CFG().goal + ' \ud83c\udf45. Try /pomo start [task].'); }
        else line(LABEL[s.phase] + (s.running ? ' ' + mmss(remainingMs()) + ' left' : s.pending ? ' ready to start' : ' paused at ' + mmss(remainingMs())) + (s.task != null ? ' \u00b7 ' + titleFor(s.task) : '') + ' \u00b7 session ' + (((s.cycle || 0) % CFG().every) + (s.phase === 'focus' ? 1 : 0)) + '/' + CFG().every);
    }
    return out;
  }

  /* ---------- desktop widget commands, sync reload, notification actions ---------- */
  function handleCmd(c) { ({ toggle, finish, stop, more: () => extend(5), open: () => openPanel() }[c] || (() => {}))(); }
  if (window.desktop && desktop.pomo && desktop.pomo.onCommand) desktop.pomo.onCommand(handleCmd);
  if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'pomodoro-action') { const s = S(); if (s.pending) resume(); else openPanel(); } });

  async function reload() {
    const before = S();
    await load();
    const s = S(); changed();
    if (s.by && s.by !== devId && (s.v !== before.v) && s.running) toast('\ud83c\udf45 ' + LABEL[s.phase] + ' started on another device: ' + mmss(remainingMs()) + ' left.');
    nativeSync();
  }

  async function init() {
    await load();
    // a session that ended while the app was closed
    const s = S(); if (s.running && Date.now() >= s.endAt) await complete(false);
    ensureChip(); paintWidget(); paintLive(); changed(); nativeSync();
    try { if (typeof renderBody === 'function' && typeof ROWS !== 'undefined' && ROWS.length) renderBody(); } catch (e) { /* the table draws itself later */ }
    window.addEventListener('resize', () => { if (ui.x != null) paintWidget(); });
  }
  window.pomodoro = {
    init, reload, command, toggle, pause, resume, finish, stop, extend, setTask, setPrefs, startFocus, open: openPanel, menuItems,
    badgeHtml, taskSeconds: (key) => (CFG().logToTask ? secondsFor(key) : 0), stats, state: () => JSON.parse(JSON.stringify(D.state)), settings: () => Object.assign({}, D.settings),
    log: () => D.log.slice(), playTone, version: 1
  };
  const go = () => setTimeout(init, 60);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
})();
