/* Search everything: tasks, notes, evidence file names, planner events and the action log.
   Feeds the command palette (Ctrl+K). Each result is { group, label, hint, run }. */
(() => {
  'use strict';
  if (window.gsearch) return;
  const terms = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const all = (hay, ts) => ts.every((t) => hay.includes(t));
  const L = (v) => String(v == null ? '' : v);
  const cut = (s, n) => { s = L(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s; };
  const tabOf = (id) => { const el = document.getElementById(id); const t = el && el.closest ? el.closest('.tab-content') : null; return t ? t.id.replace(/^tab-/, '') : null; };
  const flash = (el) => { if (!el) return; el.style.transition = 'box-shadow .3s'; el.style.boxShadow = '0 0 0 3px var(--signal) inset'; setTimeout(() => { el.style.boxShadow = ''; }, 2400); };

  function jumpToRow(i) {
    try { switchTab('board'); } catch (e) { /* ignore */ }
    try {
      Object.keys(FILTER_STATE).forEach((k) => FILTER_STATE[k] && FILTER_STATE[k].clear && FILTER_STATE[k].clear());
      const s = document.getElementById('fSearch'); if (s && s.value) { s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); }
      populateFilters(); renderBody(); updateBulkBar(); renderViewStatusLine();
    } catch (e) { /* the table still shows */ }
    setTimeout(() => {
      const c = document.querySelector('.cell[data-row-i="' + i + '"]'); if (!c) return;
      c.scrollIntoView({ block: 'center' }); flash(c.closest('tr')); try { c.focus(); } catch (e) { /* ignore */ }
    }, 140);
  }

  const taskTitle = (key) => {
    try { const ix = colIdx('Index'), ti = colIdx('Task'); const r = ROWS.find((x) => L(x[ix]) === L(key)); return r ? L(r[ti]) : ''; } catch (e) { return ''; }
  };

  function tasks(ts) {
    const out = [];
    try {
      const ix = colIdx('Index'), ti = colIdx('Task'), si = colIdx('Status'), to = colIdx('Topic');
      ROWS.forEach((r, i) => {
        const hay = r.map(L).join(' \u0001 ').toLowerCase();
        if (!all(hay, ts)) return;
        const title = L(r[ti]).toLowerCase(), score = all(title, ts) ? 0 : 1;
        out.push({ score, group: 'Tasks', label: '\ud83d\udccb ' + (ix >= 0 && r[ix] !== '' ? '#' + r[ix] + ' ' : '') + cut(r[ti] || r[colIdx('Sub-Topic')] || '(untitled)', 80), hint: [r[si], r[to]].filter(Boolean).join(' \u00b7 '), run: () => jumpToRow(i) });
      });
    } catch (e) { /* ignore */ }
    return out.sort((a, b) => a.score - b.score).slice(0, 8);
  }

  function notes(ts) {
    const out = [];
    try {
      NOTES.forEach((n) => {
        const hay = [n.title, n.body, n.attendees, n.actions].map(L).join(' ').toLowerCase();
        if (!all(hay, ts)) return;
        out.push({ group: 'Notes and MoM', label: (n.type === 'mom' ? '\ud83d\udc65 ' : '\ud83d\udcdd ') + cut(n.title || '(untitled)', 70), hint: n.date ? new Date(n.date).toLocaleDateString() : '', run: () => { const t = tabOf('notesList'); if (t) switchTab(t); setTimeout(() => openNoteEditor(n.id), 80); } });
      });
    } catch (e) { /* ignore */ }
    return out.slice(0, 5);
  }

  async function evidenceHits(ts) {
    const out = [];
    try {
      const EVD = window.evidence;
      if (!EVD || !EVD.all) return out;
      await EVD.ready();
      EVD.all().forEach((f) => {
        const tt = taskTitle(f.key), hay = (f.name + ' ' + tt).toLowerCase();
        if (!all(hay, ts)) return;
        out.push({ group: 'Evidence files', label: '\ud83d\udcce ' + cut(f.name, 70), hint: (f.key ? '#' + f.key + ' ' : '') + cut(tt, 30), run: () => EVD.openFor(f.key) });
      });
    } catch (e) { /* ignore */ }
    return out.slice(0, 5);
  }

  async function events(ts) {
    const out = [];
    try {
      if (!window.planner || !planner.searchEvents) return out;
      (await planner.searchEvents(ts.join(' '))).forEach((ev) => {
        out.push({ group: 'Planner events', label: '\ud83d\udcc5 ' + cut(ev.title, 70), hint: new Date(ev.start).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) + (ev.repeat && ev.repeat !== 'none' ? ' \u00b7 repeats' : ''), run: () => planner.gotoEvent(ev.id) });
      });
    } catch (e) { /* ignore */ }
    return out.slice(0, 5);
  }

  function actions(ts) {
    const out = [];
    try {
      ACTION_ROWS.forEach((r) => {
        const hay = r.map(L).join(' ').toLowerCase();
        if (!all(hay, ts)) return;
        out.push({ group: 'Action log', label: '\ud83d\udee0 ' + cut(r[AC.action] || r[AC.param] || '(action)', 70), hint: [r[AC.date], r[AC.vendor], r[AC.param]].filter(Boolean).join(' \u00b7 '), run: () => { switchTab('actions'); } });
      });
    } catch (e) { /* ignore */ }
    return out.slice(0, 5);
  }

  async function search(q) {
    const ts = terms(q);
    if (!ts.length) return [];
    const parts = await Promise.all([Promise.resolve(tasks(ts)), Promise.resolve(notes(ts)), evidenceHits(ts), events(ts), Promise.resolve(actions(ts))]);
    return [].concat.apply([], parts);
  }
  window.gsearch = { search, jumpToRow };
})();
