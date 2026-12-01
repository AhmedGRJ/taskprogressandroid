import tempfile, os
import subprocess, time, sys, os, json
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
ok=True
def check(n,c):
    global ok; print(('  ok  ' if c else 'FAIL  ')+n); ok=ok and bool(c)
def ans(pg, text):
    pg.wait_for_selector('.ask-input', timeout=4000); pg.fill('.ask-input', text); pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
try:
    with sync_playwright() as p:
        b=p.chromium.launch(); ctx=b.new_context(accept_downloads=True, viewport={'width':1500,'height':950}); pg=ctx.new_page(); errs=[]; natives=[]
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: (natives.append(d.message[:50]), d.dismiss()))
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(2000)
        pg.evaluate("document.getElementById('lockSetupBtn').click()"); pg.wait_for_selector('#secModal.active')
        pg.click('[data-sec="set"]'); ans(pg,'secret123'); ans(pg,'secret123')
        check('password lock is on', pg.evaluate("security.hasPassword()"))
        pg.click('[data-sec="lock"]'); pg.wait_for_timeout(300)
        check('lock screen visible', pg.evaluate("getComputedStyle(document.getElementById('secLock')).display")=='flex')
        pg.fill('#secLockInput','wrong'); pg.keyboard.press('Enter'); pg.wait_for_timeout(700)
        check('wrong password rejected', 'Wrong password' in pg.inner_text('#secLockErr') and pg.evaluate("security.isLocked()"))
        pg.keyboard.press('Control+k'); pg.wait_for_timeout(200)
        check('palette cannot open while locked', not pg.evaluate("document.getElementById('cmdkOverlay').classList.contains('active')"))
        pg.fill('#secLockInput','secret123'); pg.keyboard.press('Enter'); pg.wait_for_timeout(800)
        check('right password unlocks', not pg.evaluate("security.isLocked()"))
        # survives reload: locked again at start
        pg.reload(); pg.wait_for_timeout(2500)
        check('locked after reload', pg.evaluate("security.isLocked()"))
        pg.fill('#secLockInput','secret123'); pg.keyboard.press('Enter'); pg.wait_for_timeout(800)
        # encrypted backup round trip
        n0 = pg.evaluate("ROWS.length"); first = pg.evaluate("ROWS[0][colIdx('Task')]")
        pg.evaluate("document.getElementById('lockSetupBtn').click()"); pg.wait_for_selector('#secModal.active')
        with pg.expect_download() as dl:
            pg.click('[data-sec="save"]'); ans(pg,'backup-pass'); ans(pg,'backup-pass')
        d = dl.value; path=os.path.join(tempfile.gettempdir(),'test.tpbak'); d.save_as(path)
        raw = open(path).read(); env = json.loads(raw)
        check('backup file is an AES-GCM envelope', env.get('format')=='taskprogress-encrypted-backup' and 'ct' in env)
        check('backup does not contain readable task text', first not in raw and 'Sample' not in raw)
        # damage the data, then restore
        pg.evaluate("ROWS.splice(0,3); commitChange()"); pg.wait_for_timeout(600)
        check('data changed before restore', pg.evaluate("ROWS.length")==n0-3)
        pg.evaluate("document.getElementById('lockSetupBtn').click()"); pg.wait_for_selector('#secModal.active')
        with pg.expect_file_chooser() as fc:
            pg.click('[data-sec="restore"]')
        fc.value.set_files(path); pg.wait_for_timeout(300)
        ans(pg,'bad-pass'); pg.wait_for_timeout(600)
        check('wrong backup password is refused', pg.evaluate("ROWS.length")==n0-3)
        pg.evaluate("document.getElementById('lockSetupBtn').click()"); pg.wait_for_selector('#secModal.active')
        with pg.expect_file_chooser() as fc2:
            pg.click('[data-sec="restore"]')
        fc2.value.set_files(path); pg.wait_for_timeout(300)
        ans(pg,'backup-pass'); pg.wait_for_timeout(500)
        pg.click('div[style*="z-index: 400"] button.primary'); pg.wait_for_timeout(3500)
        pg.fill('#secLockInput','secret123'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1200)
        print('DEBUG rows', pg.evaluate('ROWS.length'), 'n0', n0, 'first', pg.evaluate("ROWS[0][colIdx('Task')]"), 'expected', first, 'stored rows', pg.evaluate("AppStorage.get('npm-tasks-v2',false).then(r=>JSON.parse(r.value).rows.length)"), 'snap', pg.evaluate("AppStorage.get('pre-restore-snapshot',false).then(r=>r&&r.value?Object.keys(JSON.parse(r.value).keys).length:null)"))
        check('restore brought the rows back', pg.evaluate("ROWS.length")==n0 and pg.evaluate("ROWS[0][colIdx('Task')]")==first)
        check('no native dialogs: '+str(natives), not natives)
        check('no page errors '+str(errs[:2]), not errs)
        b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
