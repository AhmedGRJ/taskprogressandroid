import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
ok=True
def check(n,c):
    global ok; print(('  ok  ' if c else 'FAIL  ')+n); ok=ok and bool(c)
try:
    with sync_playwright() as p:
        b=p.chromium.launch(); pg=b.new_page(viewport={'width':1500,'height':900}); errs=[]; natives=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('dialog', lambda d: (natives.append(d.message[:60]), d.dismiss()))
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(1500)
        pg.click('.tab-btn[data-tab="board"]'); pg.wait_for_timeout(500)
        n0 = pg.evaluate("ROWS.length"); first_idx = pg.evaluate("ROWS[0][colIdx('Index')]")
        # move-to-last button
        pg.locator('tbody tr').first.locator('td.rowbtn span[title="Move to last row"]').click(); pg.wait_for_timeout(500)
        check('row moved to the end', pg.evaluate("ROWS[ROWS.length-1][colIdx('Index')]")==first_idx and pg.evaluate("ROWS.length")==n0)
        check('old row 2 is now first', pg.evaluate("ROWS[0][colIdx('Index')]")!=first_idx)
        # delete row -> in-app confirm, cancel then confirm
        pg.locator('tbody tr').first.locator('td.rowbtn span[title="Delete row"]').click(); pg.wait_for_timeout(300)
        check('delete shows in-app confirm', pg.locator('.modal-overlay.active .btn.primary', has_text='OK').count()==1)
        pg.click('.modal-overlay.active button:has-text("Cancel")'); pg.wait_for_timeout(300)
        check('cancel keeps the row', pg.evaluate("ROWS.length")==n0)
        pg.locator('tbody tr').first.locator('td.rowbtn span[title="Delete row"]').click(); pg.wait_for_timeout(300)
        pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
        check('Enter confirms delete', pg.evaluate("ROWS.length")==n0-1)
        # notice dialog (formerly alert) then typing still works
        pg.click('.tab-btn[data-tab="reports"]'); pg.wait_for_timeout(300)
        pg.evaluate("void notify('Test notice')"); pg.wait_for_timeout(300)
        check('notify dialog visible', pg.locator('.modal-overlay.active p', has_text='Test notice').count()==1)
        pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
        check('notify closes', pg.locator('.modal-overlay.active').count()==0)
        pg.click('.tab-btn[data-tab="board"]'); pg.wait_for_timeout(400)
        cell = pg.locator('div.cell[data-col-i="3"]').first
        cell.click(); pg.keyboard.type('XYZ'); pg.wait_for_timeout(300)
        check('typing in a cell works after dialogs', 'XYZ' in cell.inner_text())
        # remove blank rows path (alert replacement)
        pg.click('#cleanupBtn'); pg.wait_for_timeout(400)
        check('cleanup shows in-app notice', pg.locator('.modal-overlay.active p').count()>=1)
        pg.keyboard.press('Enter'); pg.wait_for_timeout(200)
        check('no native dialogs fired: '+str(natives), not natives)
        check('no page errors '+str(errs[:2]), not errs)
        b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
