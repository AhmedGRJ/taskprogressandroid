// Makes sure the Electron program itself is downloaded and unpacked. Runs after "npm install" and with "npm run setup".
//
// Why this exists: Electron's installer unpacks its download with a small library (extract-zip). On some Node versions
// (seen on Node 26) that library never finishes and never reports an error, so the installer exits "successfully" with
// nothing installed. This script therefore:
//   1. ignores variables that silently switch the download off (ELECTRON_SKIP_BINARY_DOWNLOAD and its npm forms),
//   2. unpacks an already downloaded zip itself, with the tools that come with the operating system
//      (tar on Windows, falling back to PowerShell; unzip elsewhere), and only then tries the library, with a time limit,
//   3. otherwise lets Electron's installer download the zip (it is kept in the cache even when unpacking fails),
//      then unpacks it as above, and tries a mirror if github.com cannot be reached,
//   4. prints what it found if it still did not work. It never fails the install.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = path.join(__dirname, '..', 'node_modules', 'electron');
const dist = path.join(dir, 'dist');
const has = (f) => fs.existsSync(path.join(dir, f));
const installed = () => has('path.txt') && has('dist') && fs.existsSync(path.join(dist, exeName()));
function exeName() { return process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron'; }
if (!fs.existsSync(dir)) process.exit(0);
if (installed()) { console.log('Electron is already installed.'); process.exit(0); }

const version = require(path.join(dir, 'package.json')).version;
const env = Object.assign({}, process.env), blocking = [];
Object.keys(env).forEach((k) => { if (/^(npm_config_)?electron_skip_binary_download$/i.test(k) && env[k] !== '' && env[k] !== '0' && env[k] !== 'false') { blocking.push(k + '=' + env[k]); delete env[k]; } });
if (blocking.length) console.log('Found ' + blocking.join(', ') + ': it switches the Electron download off, so it is ignored for this install.');

function cacheRoots() {
  const r = [];
  ['electron_config_cache', 'ELECTRON_CACHE'].forEach((k) => { if (process.env[k]) r.push(process.env[k]); });
  if (process.platform === 'win32') r.push(path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'electron', 'Cache'));
  else if (process.platform === 'darwin') r.push(path.join(os.homedir(), 'Library', 'Caches', 'electron'));
  else r.push(path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'electron'));
  return r;
}
function findZips() {
  const name = 'electron-v' + version + '-' + process.platform + '-' + process.arch + '.zip', found = [];
  cacheRoots().forEach((root) => {
    const walk = (d, depth) => {
      let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
      list.forEach((e) => { const p = path.join(d, e.name); if (e.isFile() && e.name === name) found.push(p); else if (e.isDirectory() && depth < 2) walk(p, depth + 1); });
    };
    walk(root, 0);
  });
  return found;
}

// ---- unpacking, most dependable first ----
function fresh() { fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(dist, { recursive: true }); }
function viaTar(zip) { // Windows 10 and later ship tar (bsdtar), which reads zip files
  fresh(); const r = spawnSync('tar', ['-xf', zip, '-C', dist], { encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error('tar: ' + ((r.error && r.error.message) || r.stderr || 'exit ' + r.status).toString().trim());
}
function viaPowerShell(zip) {
  fresh();
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:EZ_ZIP -DestinationPath $env:EZ_DIST -Force'], { encoding: 'utf8', env: Object.assign({}, process.env, { EZ_ZIP: zip, EZ_DIST: dist }) });
  if (r.error || r.status !== 0) throw new Error('PowerShell: ' + ((r.error && r.error.message) || r.stderr || 'exit ' + r.status).toString().trim());
}
function viaUnzip(zip) {
  fresh(); const r = spawnSync('unzip', ['-q', '-o', zip, '-d', dist], { encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error('unzip: ' + ((r.error && r.error.message) || r.stderr || 'exit ' + r.status).toString().trim());
}
function viaLibrary(zip) { // what Electron's installer uses; given a time limit because it can hang without an error
  const limit = Number(process.env.ENSURE_ELECTRON_LIB_TIMEOUT_MS) || 90000;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the unzip library did not finish within ' + Math.round(limit / 1000) + ' s (a known problem on newer Node versions: ' + process.version + ')')), limit);
    try {
      const extract = require(require.resolve('extract-zip', { paths: [dir, path.join(__dirname, '..')] }));
      fresh(); extract(zip, { dir: dist }).then(() => { clearTimeout(timer); resolve(); }, (e) => { clearTimeout(timer); reject(e); });
    } catch (e) { clearTimeout(timer); reject(e); }
  });
}
function finish() {
  const exe = exeName();
  if (!fs.existsSync(path.join(dist, exe))) throw new Error('the zip does not contain ' + exe + ' (it may be damaged, cut short, or removed by antivirus)');
  if (process.platform !== 'win32') { try { fs.chmodSync(path.join(dist, exe), 0o755); } catch (e) { /* ignore */ } }
  fs.writeFileSync(path.join(dir, 'path.txt'), exe);
}
const errors = [];
async function unpack(zip) {
  const methods = process.platform === 'win32' ? [['tar', viaTar], ['PowerShell', viaPowerShell]] : [['unzip', viaUnzip]];
  if (process.env.ENSURE_ELECTRON_TEST_NO_SYSTEM) methods.length = 0;
  for (const [name, fn] of methods) {
    try { fn(zip); finish(); if (installed()) { console.log('  unpacked with ' + name); return true; } }
    catch (e) { errors.push(name + ': ' + e.message); console.log('  ' + name + ' could not unpack it: ' + e.message); }
  }
  try { await viaLibrary(zip); finish(); if (installed()) { console.log('  unpacked with the unzip library'); return true; } }
  catch (e) { errors.push('library: ' + e.message); console.log('  the unzip library could not unpack it: ' + e.message); }
  return false;
}
async function unpackFromCache() {
  for (const zip of findZips()) { console.log('Unpacking ' + zip + ' ...'); if (await unpack(zip)) return true; }
  return false;
}
function runInstaller(label, extra) {
  console.log(label);
  const r = spawnSync(process.execPath, [path.join(dir, 'install.js')], { stdio: 'inherit', env: Object.assign({}, env, extra || {}) });
  console.log('  (installer finished with code ' + r.status + (r.error ? ', ' + r.error.message : '') + '; Electron files present: ' + (installed() ? 'yes' : 'no') + ')');
  return installed();
}

(async () => {
  let ok = await unpackFromCache();
  if (!ok) ok = runInstaller('Downloading Electron (about 100 MB)...') || await unpackFromCache();
  if (!ok && !process.env.ELECTRON_MIRROR) ok = runInstaller('That did not work. Trying the npmmirror.com mirror...', { ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/' }) || await unpackFromCache();
  if (ok) { console.log('Electron is installed. Start the app with: npm start'); return; }

  console.log('\n*** Electron is NOT installed yet, so "npm start" will fail. ***');
  console.log('What I found (please send this block if you ask for help):');
  console.log('  node ' + process.version + ' on ' + process.platform + '-' + process.arch + ', electron package ' + version);
  console.log('  folder ' + dir + ' contains: ' + (fs.readdirSync(dir).join(', ') || '(empty)'));
  console.log('  path.txt: ' + (has('path.txt') ? 'yes' : 'no') + ', dist folder: ' + (has('dist') ? 'yes (' + fs.readdirSync(dist).length + ' entries)' : 'no'));
  console.log('  downloaded zip in cache: ' + (findZips().join('; ') || 'none'));
  if (errors.length) console.log('  unpack errors: ' + errors.join(' | '));
  const vars = Object.keys(process.env).filter((k) => /electron|^npm_config_(registry|proxy|https_proxy|ignore_scripts)|^https?_proxy$|^no_proxy$/i.test(k));
  console.log('  related settings: ' + (vars.length ? vars.map((k) => k + '=' + process.env[k]).join(', ') : 'none'));
  if (blocking.length) console.log('A variable that disables the download was set: ' + blocking.join(', ') + '. Clear it (PowerShell: Remove-Item Env:ELECTRON_SKIP_BINARY_DOWNLOAD), and a ".npmrc" line "electron_skip_binary_download=true" if you have one, then run: npm run setup');
  if (findZips().length) console.log('The file is downloaded but could not be unpacked. On Windows this is usually antivirus or "controlled folder access" removing or locking electron.exe: exclude this project folder (and %LOCALAPPDATA%\\electron) from it, delete node_modules\\electron, run npm install, then npm run setup. Using Node 22 or 24 (LTS) instead of ' + process.version + ' also avoids the unpacking problem.');
  else console.log('If the lines above show a network error, github.com is probably blocked here. Try:  $env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"; npm run setup   (or set HTTPS_PROXY the same way)');
  console.log('No download possible at all: copy "electron-v' + version + '-' + process.platform + '-' + process.arch + '.zip" from another PC into the cache folder (' + cacheRoots().pop() + ') and run: npm run setup');
})().catch((e) => { console.log('Unexpected problem: ' + e.message); });
