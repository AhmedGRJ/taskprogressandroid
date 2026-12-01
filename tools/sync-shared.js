#!/usr/bin/env node
/* Keeps the copies of the shared web app in step.
 *
 * The dashboard lives in npm-progress-pwa/. The Windows (Electron) and Tauri apps carry their own copy in app/, and the Android app
 * builds its www/ from it. Edit the files in npm-progress-pwa/, then run:
 *
 *     node tools/sync-shared.js            copy changed shared files into the other builds (and rebuild the Android www/)
 *     node tools/sync-shared.js --check    only report differences (exit code 1 if there are any); changes nothing
 *     node tools/sync-shared.js --index    also show how each build's index.html differs from the web app's
 *
 * index.html is NOT copied: each build has its own copy with the same small patches applied by hand
 * (see HANDOFF.md, "index.html"). Change it in all three places, then check with --index.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..'), src = path.join(root, 'npm-progress-pwa');
const targets = ['npm-console-desktop/app', 'npm-console-tauri/app'].map((t) => path.join(root, t));
const SKIP = new Set(['index.html', 'server.py', 'sw.js', 'README.md', 'sync-relay.js', 'manifest.webmanifest', 'start.bat', 'start.sh', 'icons', '__pycache__']);
// Files a build deliberately extends: its copy is the web app's file plus an extra block that starts at the marker.
// The sync keeps that block and only refreshes the part above it.
const EXTENDED = { 'npm-console-tauri/app/console.css': '/* Custom window controls (Tauri build' };
const args = process.argv.slice(2), checkOnly = args.includes('--check'), showIndex = args.includes('--index');

function walk(dir, rel, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (!rel && SKIP.has(e.name)) return;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), r, out); else out.push(r);
  });
  return out;
}
const same = (a, b) => fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));
const keyOf = (t, f) => path.relative(root, path.join(t, f)).split(path.sep).join('/');
function expected(t, f) { // what the copy should contain, or null when it should simply equal the web app's file
  const marker = EXTENDED[keyOf(t, f)]; if (!marker) return null;
  const base = fs.readFileSync(path.join(src, f), 'utf8'), cur = fs.existsSync(path.join(t, f)) ? fs.readFileSync(path.join(t, f), 'utf8') : '';
  const at = cur.indexOf(marker); if (at < 0) throw new Error(keyOf(t, f) + ' lost its extra block (marker "' + marker + '" not found): restore it from version control before syncing.');
  return base.replace(/\s+$/, '') + '\n\n' + cur.slice(at);
}
function inStep(t, f) {
  const exp = expected(t, f);
  return exp === null ? same(path.join(src, f), path.join(t, f)) : fs.readFileSync(path.join(t, f), 'utf8') === exp;
}
const files = walk(src, '', []);
let diffs = 0;

targets.forEach((t) => {
  const name = path.relative(root, t);
  const changed = files.filter((f) => !inStep(t, f));
  changed.forEach((f) => {
    diffs++;
    if (checkOnly) { console.log('differs: ' + name + '/' + f); return; }
    fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true });
    const exp = expected(t, f);
    if (exp === null) fs.copyFileSync(path.join(src, f), path.join(t, f)); else fs.writeFileSync(path.join(t, f), exp);
    console.log('copied:  ' + name + '/' + f + (exp === null ? '' : ' (kept this build\'s extra block)'));
  });
  if (!changed.length) console.log('in step: ' + name);
});

// the relay is shared by the web app folder, the Windows app (hub) and the stand-alone folder
['npm-console-desktop/sync-relay.js', 'sync-relay/sync-relay.js'].forEach((rel) => {
  const dst = path.join(root, rel), s = path.join(src, 'sync-relay.js');
  if (same(s, dst)) { console.log('in step: ' + rel); return; }
  diffs++;
  if (checkOnly) console.log('differs: ' + rel); else { fs.copyFileSync(s, dst); console.log('copied:  ' + rel); }
});

if (!checkOnly) {
  const r = spawnSync(process.execPath, [path.join(root, 'npm-console-android', 'tools', 'make-www.js')], { encoding: 'utf8' });
  console.log(r.status === 0 ? 'rebuilt: npm-console-android/www (now run "npx cap sync android" there, or "npm run sync")' : 'could not rebuild the Android www/: ' + (r.stderr || r.stdout));
}

if (showIndex) {
  const base = fs.readFileSync(path.join(src, 'index.html'), 'utf8').split('\n');
  targets.forEach((t) => {
    const other = fs.readFileSync(path.join(t, 'index.html'), 'utf8').split('\n'), a = new Set(base), b = new Set(other);
    const onlyBase = base.filter((l) => !b.has(l)), onlyOther = other.filter((l) => !a.has(l));
    console.log('\n' + path.relative(root, t) + '/index.html: ' + onlyBase.length + ' line(s) only in the web app, ' + onlyOther.length + ' only here');
    onlyBase.slice(0, 8).forEach((l) => console.log('  web app: ' + l.trim().slice(0, 140)));
    onlyOther.slice(0, 8).forEach((l) => console.log('  this build: ' + l.trim().slice(0, 140)));
  });
}
process.exit(checkOnly && diffs ? 1 : 0);
