/* Password lock and encrypted backups.
   - The lock screen asks for a password on start, after an idle time, or when you press Lock now.
     The password is never stored: only a salted PBKDF2-SHA256 hash, kept on this device.
   - An encrypted backup is one file (.tpbak): AES-256-GCM, key derived from your password with PBKDF2 (250 000 rounds).
   The lock keeps other people out of the app window. It does not encrypt the files on the disk:
   use BitLocker / device encryption for that, and the encrypted backup for copies that leave the device. */
(() => {
  'use strict';
  if (window.security) return;
  const LOCK_KEY = 'lock-v2', ITER_LOCK = 200000, ITER_BAK = 250000, MIN_LEN = 6;
  // Everything a restore puts back. Device-only keys (lock, sync passphrase, tab, zoom) are left out on purpose.
  const DATA_KEYS = ['npm-tasks-v2', 'notes-journal', 'planner-v1', 'pomodoro-v1', 'evidence-v1', 'action-tracker-v1', 'subtasks', 'archived-tasks', 'row-history', 'last-edited-ts', 'time-log', 'report-history', 'boss-email', 'filter-presets', 'view-prefs', 'hidden-cols', 'quarter-goal', 'company-logo', 'ai-config', 'today-widget-order', 'print-opts', 'bridge-history', 'visit-baseline'];
  const enc = new TextEncoder(), dec = new TextDecoder();
  const toast = (m, o) => { if (typeof showToast === 'function') showToast(m, o); };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ask = (m, d, o) => (window.askText ? window.askText(m, d, o) : Promise.resolve(prompt(m, d)));

  /* ---------- crypto helpers ---------- */
  const hasCrypto = () => !!(window.crypto && crypto.subtle);
  const b64 = (buf) => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const base = (pw) => crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits', 'deriveKey']);
  async function hashPw(pw, salt, iter) { return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, await base(pw), 256)); }
  async function aesKey(pw, salt, iter) { return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, await base(pw), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
  async function encryptText(text, pw) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(pw, salt, ITER_BAK), enc.encode(text));
    return JSON.stringify({ format: 'taskprogress-encrypted-backup', v: 1, kdf: 'PBKDF2-SHA256', iter: ITER_BAK, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
  }
  async function decryptText(envelope, pw) {
    const e = typeof envelope === 'string' ? JSON.parse(envelope) : envelope;
    if (!e || e.format !== 'taskprogress-encrypted-backup') throw new Error('This is not an encrypted Task Progress backup.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(e.iv) }, await aesKey(pw, unb64(e.salt), e.iter || ITER_BAK), unb64(e.ct));
    return dec.decode(pt);
  }

  /* ---------- lock state ---------- */
  let cfg = null, locked = false, lastActive = Date.now(), timer = null;
  async function loadCfg() {
    try { const r = await AppStorage.get(LOCK_KEY, false); cfg = r && r.value ? JSON.parse(r.value) : null; } catch (e) { cfg = null; }
    return cfg;
  }
  async function saveCfg(c) { cfg = c; try { await AppStorage.set(LOCK_KEY, c ? JSON.stringify(c) : '', false); } catch (e) { toast('Could not save the lock settings.', { type: 'error' }); } }
  const hasPassword = () => !!(cfg && cfg.hash);
  async function verify(pw) { return !!cfg && (await hashPw(pw, unb64(cfg.salt), cfg.iter || ITER_LOCK)) === cfg.hash; }

  /* ---------- lock screen ---------- */
  function overlay() {
    let ov = document.getElementById('secLock'); if (ov) return ov;
    ov = document.createElement('div'); ov.id = 'secLock';
    ov.style.cssText = 'position:fixed;inset:0;z-index:9500;background:var(--bg);display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;';
    ov.innerHTML = '<div style="font-size:15px;color:var(--sub);font-family:Rajdhani,sans-serif;">\ud83d\udd12 Task Progress is locked</div>' +
      '<input type="password" id="secLockInput" autocomplete="off" placeholder="Password" style="width:min(280px,80vw);padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);font:inherit;text-align:center;">' +
      '<button type="button" class="btn primary" id="secLockBtn" style="min-width:140px;">Unlock</button>' +
      '<div id="secLockErr" style="color:var(--danger,#d33);font-size:12.5px;min-height:16px;"></div>';
    document.body.appendChild(ov);
    const go = async () => {
      const inp = ov.querySelector('#secLockInput'), err = ov.querySelector('#secLockErr');
      if (!inp.value) return;
      let ok = false; try { ok = await verify(inp.value); } catch (e) { ok = false; }
      if (ok) { unlock(); } else { err.textContent = 'Wrong password'; inp.value = ''; inp.focus(); }
    };
    ov.querySelector('#secLockBtn').onclick = go;
    ov.querySelector('#secLockInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    return ov;
  }
  // While locked, keep keystrokes away from the app behind the overlay (shortcuts, palette, table cells).
  document.addEventListener('keydown', (e) => {
    if (!locked) return;
    const ov = document.getElementById('secLock');
    if (ov && ov.contains(e.target)) {
      // typing and paste are fine; app shortcuts (Ctrl+K, Ctrl+Alt+arrows ...) are not
      if ((e.ctrlKey || e.metaKey || e.altKey) && ['v', 'a', 'c', 'x'].indexOf(String(e.key).toLowerCase()) < 0) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    e.preventDefault(); e.stopPropagation();
    const inp = ov && ov.querySelector('#secLockInput'); if (inp) inp.focus();
  }, true);
  function lock() {
    if (!hasPassword() || locked) return false;
    locked = true;
    document.querySelectorAll('.modal-overlay.active').forEach((m) => { if (m.id !== 'secLock') m.classList.remove('active'); });
    const ov = overlay(); ov.style.display = 'flex';
    const inp = ov.querySelector('#secLockInput'); inp.value = ''; ov.querySelector('#secLockErr').textContent = '';
    setTimeout(() => inp.focus(), 50);
    return true;
  }
  function unlock() { locked = false; lastActive = Date.now(); const ov = document.getElementById('secLock'); if (ov) ov.style.display = 'none'; }
  async function checkLock() { await loadCfg(); if (hasPassword()) lock(); return locked; }

  /* ---------- idle auto-lock ---------- */
  const bump = () => { if (!locked) lastActive = Date.now(); };
  ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => document.addEventListener(ev, bump, { passive: true, capture: true }));
  function idleCheck() {
    if (locked || !hasPassword() || !cfg.autoMin) return;
    if (Date.now() - lastActive >= cfg.autoMin * 60000) lock();
  }
  timer = setInterval(idleCheck, 10000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') idleCheck(); });

  /* ---------- password actions ---------- */
  async function newPassword(title) {
    if (!hasCrypto()) { toast('Passwords need a secure page (https, localhost or the app itself).', { type: 'error' }); return null; }
    const a = await ask('Choose a password (at least ' + MIN_LEN + ' characters). There is no way to recover it: keep it somewhere safe.', '', { title, type: 'password' });
    if (a == null) return null;
    if (a.length < MIN_LEN) { toast('The password needs at least ' + MIN_LEN + ' characters.', { type: 'error' }); return null; }
    const b = await ask('Type the same password again to confirm.', '', { title, type: 'password' });
    if (b == null) return null;
    if (a !== b) { toast('The two passwords are different.', { type: 'error' }); return null; }
    return a;
  }
  async function requireCurrent(title) {
    if (!hasPassword()) return true;
    const cur = await ask('Enter your current password.', '', { title, type: 'password' });
    if (cur == null) return false;
    let ok = false; try { ok = await verify(cur); } catch (e) { ok = false; }
    if (!ok) toast('Wrong password.', { type: 'error' });
    return ok;
  }
  async function setPassword() {
    if (!(await requireCurrent('Change password'))) return;
    const pw = await newPassword(hasPassword() ? 'Change password' : 'Set a password'); if (!pw) return;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    await saveCfg({ v: 1, salt: b64(salt), iter: ITER_LOCK, hash: await hashPw(pw, salt, ITER_LOCK), autoMin: cfg && cfg.autoMin != null ? cfg.autoMin : 10 });
    try { await AppStorage.set('lock-pin', '', false); } catch (e) { /* the old 4-digit PIN is replaced */ }
    toast('Password lock is on.'); render();
  }
  async function removePassword() {
    if (!hasPassword()) return;
    if (!(await requireCurrent('Remove password'))) return;
    await saveCfg(null); toast('Password lock removed.'); render();
  }
  async function setAuto(min) { if (!hasPassword()) return; await saveCfg(Object.assign({}, cfg, { autoMin: min })); toast(min ? 'Auto-lock after ' + min + ' min of inactivity.' : 'Auto-lock is off.'); }

  /* ---------- encrypted backup ---------- */
  let frozen = false;
  const origSet = AppStorage.set.bind(AppStorage);
  const rawSet = (k, v) => origSet(k, v, false);
  AppStorage.set = (k, v, shared) => (frozen && DATA_KEYS.indexOf(k) >= 0 ? Promise.resolve(null) : origSet(k, v, shared));
  async function collect() {
    const keys = {}; let n = 0;
    // make sure what is on screen has reached the storage before it is copied
    try { if (typeof saveState === 'function') await saveState(); } catch (e) { /* copy what is stored */ }
    for (const k of DATA_KEYS) { try { const r = await AppStorage.get(k, false); if (r && r.value != null && r.value !== '') { keys[k] = r.value; n++; } } catch (e) { /* missing key */ } }
    return { app: 'task-progress', savedAt: new Date().toISOString(), keys, count: n };
  }
  async function saveEncrypted() {
    if (!hasCrypto()) { toast('Encryption needs a secure page (https, localhost or the app itself).', { type: 'error' }); return; }
    const pw = await newPassword('Encrypted backup'); if (!pw) return;
    try {
      const payload = await collect();
      const file = await encryptText(JSON.stringify(payload), pw);
      const blob = new Blob([file], { type: 'application/octet-stream' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'task_progress_backup_' + new Date().toISOString().slice(0, 10) + '.tpbak'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Encrypted backup saved (' + payload.count + ' data sets).');
    } catch (e) { toast('Could not create the backup: ' + (e && e.message || e), { type: 'error' }); }
  }
  function pickFile() {
    return new Promise((resolve) => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.tpbak,application/json,.json'; inp.style.display = 'none';
      inp.onchange = () => { const f = inp.files && inp.files[0]; inp.remove(); resolve(f || null); };
      document.body.appendChild(inp); inp.click();
    });
  }
  async function restoreEncrypted() {
    if (!hasCrypto()) { toast('Decryption needs a secure page (https, localhost or the app itself).', { type: 'error' }); return; }
    const f = await pickFile(); if (!f) return;
    let text; try { text = await f.text(); JSON.parse(text); } catch (e) { toast('That file is not a Task Progress backup.', { type: 'error' }); return; }
    const pw = await ask('Enter the password of this backup.', '', { title: 'Restore encrypted backup', type: 'password' }); if (pw == null) return;
    let payload;
    try { payload = JSON.parse(await decryptText(text, pw)); } catch (e) { toast('Could not open the backup: wrong password or damaged file.', { type: 'error' }); return; }
    if (!payload || payload.app !== 'task-progress' || !payload.keys) { toast('The backup has an unexpected format.', { type: 'error' }); return; }
    const when = payload.savedAt ? new Date(payload.savedAt).toLocaleString() : 'unknown date';
    const ok = await window.askConfirm('Replace the data on this device with the backup from ' + when + '?\n\nA copy of your current data is kept first, so you can go back from Restore Auto-Backup.', { title: 'Restore backup', okLabel: 'Restore' });
    if (!ok) return;
    try {
      const snap = await collect(); await AppStorage.set('pre-restore-snapshot', JSON.stringify(snap), false);
      // from here until the reload, the running app must not save its in-memory (old) data over the restored data
      frozen = true;
      for (const k of Object.keys(payload.keys)) { if (DATA_KEYS.indexOf(k) >= 0) await rawSet(k, payload.keys[k]); }
      toast('Backup restored. Reloading\u2026'); setTimeout(() => location.reload(), 900);
    } catch (e) { frozen = false; toast('Restore failed: ' + (e && e.message || e), { type: 'error' }); }
  }

  /* ---------- settings window ---------- */
  function render() {
    const m = document.getElementById('secModal'); if (!m) return;
    const on = hasPassword(), a = on ? (cfg.autoMin || 0) : 0;
    m.querySelector('.modal').innerHTML = '<h3>\ud83d\udd12 Security</h3>' +
      '<p style="font-size:12.5px;color:var(--sub);margin:0 0 8px;">' + (on ? 'Password lock is <b>on</b> for this device.' : 'No password set. Anyone who opens the app on this device can see your tasks.') + '</p>' +
      '<div class="row" style="flex-wrap:wrap;gap:8px;"><button class="btn primary" data-sec="set" type="button">' + (on ? 'Change password' : 'Set a password') + '</button>' + (on ? '<button class="btn" data-sec="lock" type="button">Lock now</button><button class="btn" data-sec="remove" type="button">Remove password</button>' : '') + '</div>' +
      (on ? '<label style="display:block;margin-top:10px;font-size:12.5px;">Lock automatically after <select data-sec-auto style="margin-left:6px;">' + [[0, 'never'], [1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes'], [60, '1 hour']].map(([v, l]) => '<option value="' + v + '"' + (a === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select> of inactivity</label>' : '') +
      '<h4 style="margin:16px 0 4px;">Encrypted backup</h4>' +
      '<p style="font-size:12.5px;color:var(--sub);margin:0 0 8px;">One file protected with AES-256 and a password you choose: tasks, notes, planner, Pomodoro log, action log and settings. Attached evidence files are not included (use Evidence \u2192 download all).</p>' +
      '<div class="row" style="flex-wrap:wrap;gap:8px;"><button class="btn" data-sec="save" type="button">Save encrypted backup\u2026</button><button class="btn" data-sec="restore" type="button">Restore encrypted backup\u2026</button></div>' +
      '<p style="font-size:11.5px;color:var(--sub);margin:14px 0 0;">The lock keeps people out of the app window; it does not encrypt the files on the disk (use BitLocker or the device encryption for that). Sync can be end-to-end encrypted with its own passphrase in the Sync settings.</p>' +
      '<div class="row"><button class="btn" data-sec="close" type="button">Close</button></div>';
  }
  async function openSettings() {
    await loadCfg();
    let m = document.getElementById('secModal');
    if (!m) {
      m = document.createElement('div'); m.id = 'secModal'; m.className = 'modal-overlay'; m.innerHTML = '<div class="modal" style="max-width:480px;"></div>';
      document.body.appendChild(m);
      m.addEventListener('mousedown', (e) => { if (e.target === m) m.classList.remove('active'); });
      m.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-sec]'); if (!b) return; const a = b.dataset.sec;
        if (a === 'close') m.classList.remove('active');
        else if (a === 'set') await setPassword();
        else if (a === 'remove') await removePassword();
        else if (a === 'lock') { m.classList.remove('active'); lock(); }
        else if (a === 'save') await saveEncrypted();
        else if (a === 'restore') await restoreEncrypted();
      });
      m.addEventListener('change', (e) => { if (e.target.hasAttribute('data-sec-auto')) setAuto(parseInt(e.target.value, 10) || 0); });
    }
    render(); m.classList.add('active');
  }

  document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); if (!lock()) toast('Set a password first (\ud83d\udd12 Lock button).'); } });
  window.security = { openSettings, checkLock, lock, unlock, isLocked: () => locked, hasPassword, saveEncrypted, restoreEncrypted, encryptText, decryptText, DATA_KEYS };
  // lock as early as possible, whether or not the page's own startup already asked
  const early = () => { checkLock(); };
  if (document.readyState === 'complete') early(); else window.addEventListener('load', early);
})();
