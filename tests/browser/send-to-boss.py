import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.5)
ok = True
def check(name, cond):
    global ok
    print(('  ok  ' if cond else 'FAIL  ') + name)
    ok = ok and bool(cond)
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={'width':1400,'height':900})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        # simulate Electron: prompt() throws exactly like the user's error
        pg.route('**/api/chat', lambda r: r.fulfill(status=200, content_type='application/json', body='{"message":{"role":"assistant","content":"Weekly summary: all on track."},"done":true}'))
        pg.add_init_script("window.prompt = function(){ throw new Error('prompt() is and will not be supported.'); };")
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(1500); pg.click('.tab-btn[data-tab="reports"]'); pg.wait_for_timeout(500)
        pg.select_option('#reportScope','all')
        pg.click('#sendBossBtn'); pg.wait_for_timeout(500)
        check('email dialog appears (no prompt() error toast)', pg.locator('.modal-overlay.active .ask-input').count()==1)
        check('no prompt() error shown', 'prompt() is and will not' not in pg.content())
        # Cancel path
        pg.click('.ask-cancel'); pg.wait_for_timeout(300)
        check('cancel closes dialog and button re-enabled', pg.locator('.ask-input').count()==0 and pg.locator('#sendBossBtn').is_enabled())
        # Enter path
        pg.click('#sendBossBtn'); pg.wait_for_timeout(300)
        pg.fill('.ask-input', 'boss@example.com'); pg.keyboard.press('Enter'); pg.wait_for_timeout(3000)
        title = pg.inner_text('#aiModalTitle')
        check('report modal opens after entering email: ' + title, title.startswith('Ready to send'))
        check('recipient shown', 'boss@example.com' in pg.inner_text('#aiModalBody'))
        # Change recipient flow
        pg.click('#changeBossEmailBtn'); pg.wait_for_timeout(300)
        check('change-recipient dialog is prefilled', pg.input_value('.ask-input')=='boss@example.com')
        pg.fill('.ask-input','new@example.com'); pg.click('.ask-ok'); pg.wait_for_timeout(500)
        # Escape path
        pg.click('#aiModalCloseBtn')
        pg.click('#sendBossBtn'); pg.wait_for_timeout(3000)
        check('second send uses the saved (updated) email', 'new@example.com' in pg.inner_text('#aiModalBody'))
        check('no page errors: ' + str(errs[:2]), not errs)
        b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
