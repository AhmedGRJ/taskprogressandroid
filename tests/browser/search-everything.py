import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
ok=True
def check(n,c):
    global ok; print(('  ok  ' if c else 'FAIL  ')+n); ok=ok and bool(c)
try:
    with sync_playwright() as p:
        b=p.chromium.launch(); pg=b.new_page(viewport={'width':1500,'height':950}); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(2000)
        pg.evaluate("NOTES.push({id:'nt1', title:'Handover meeting notes', body:'agreed the cluster plan', type:'note', date:new Date().toISOString()})")
        pg.evaluate("evidence.ready().then(()=>evidence.add(String(ROWS[0][colIdx('Index')]), [new File(['abc'],'handover-screenshot.txt',{type:'text/plain'})]))")
        pg.keyboard.press('Control+k'); pg.wait_for_timeout(300)
        pg.fill('#cmdkInput','handover'); pg.wait_for_timeout(1200)
        groups = pg.evaluate("Array.from(document.querySelectorAll('.cmdk-group')).map(e=>e.textContent)")
        print('groups:', groups)
        check('Tasks group appears', 'Tasks' in groups)
        check('Notes group appears', 'Notes and MoM' in groups)
        check('Evidence group appears', 'Evidence files' in groups)
        items = pg.evaluate("Array.from(document.querySelectorAll('.cmdk-item')).map(e=>e.innerText.replace(/\\n/g,' | '))")
        print('first items:', items[:6])
        # pick the first task result with the keyboard and verify the board jumps to it
        idx = next(i for i,t in enumerate(items) if t.startswith('📋'))
        for _ in range(idx): pg.keyboard.press('ArrowDown')
        pg.keyboard.press('Enter'); pg.wait_for_timeout(700)
        check('switched to Board tab', pg.evaluate("document.getElementById('tab-board').classList.contains('active')"))
        check('a cell has focus', pg.evaluate("!!document.activeElement.closest('.cell')"))
        # events search API does not break
        check('planner.searchEvents works', pg.evaluate("planner.searchEvents('zzzz').then(r=>Array.isArray(r))"))
        check('no page errors '+str(errs[:2]), not errs)
        b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
