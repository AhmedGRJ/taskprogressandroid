import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
ok=True
def check(n,c):
    global ok; print(('  ok  ' if c else 'FAIL  ')+n); ok=ok and bool(c)
try:
    with sync_playwright() as p:
        b=p.chromium.launch(); pg=b.new_page(viewport={'width':1400,'height':900}); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.add_init_script("window.prompt = function(){ throw new Error('prompt() is and will not be supported.'); };")
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(1500)
        n0 = pg.evaluate("HEADERS.length")
        pg.evaluate("void addColumn()"); pg.wait_for_timeout(300)
        check('addColumn dialog', pg.locator('.ask-input').count()==1)
        pg.fill('.ask-input','Test Col'); pg.click('.ask-ok'); pg.wait_for_timeout(500)
        check('column actually added', pg.evaluate("HEADERS.length")==n0+1 and pg.evaluate("HEADERS.includes('Test Col')"))
        pg.evaluate("void setGoal()"); pg.wait_for_timeout(300)
        pg.fill('.ask-input','12'); pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
        check('quarter goal saved', 'Quarterly goal saved' in pg.content() or pg.locator('.ask-input').count()==0)
        pg.evaluate("document.getElementById('savePresetBtn').click()"); pg.wait_for_timeout(300)
        check('save-view dialog', pg.locator('.ask-input').count()==1)
        pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
        pg.evaluate("document.getElementById('templateBtn').click()"); pg.wait_for_timeout(300)
        check('template dialog lists templates', pg.locator('.modal-overlay.active p').last.inner_text().startswith('Pick a template'))
        n1=pg.evaluate("ROWS.length"); pg.fill('.ask-input','1'); pg.click('.ask-ok'); pg.wait_for_timeout(600)
        check('template row added', pg.evaluate("ROWS.length")==n1+1)
        check('no page errors '+str(errs[:2]), not errs)
        b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
