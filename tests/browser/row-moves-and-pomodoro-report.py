import tempfile, os
import subprocess, time, sys, json
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
ok=True
def check(n,c):
    global ok; print(('  ok  ' if c else 'FAIL  ')+n); ok=ok and bool(c)
DAY=86400000
def ent(i, days_ago, task, mins):
    start = int(time.time()*1000) - days_ago*DAY
    return {'id':'t%d'%i,'kind':'focus','task':task,'start':start,'end':start+mins*60000,'sec':mins*60,'done':True}
log=[ent(1,0,'1',50),ent(2,1,'1',25),ent(3,2,'2',50),ent(4,8,'1',75),ent(5,9,'3',50),ent(6,16,'2',100)]
pom={'settings':{},'state':{},'tasks':{},'log':log}
try:
    with sync_playwright() as p:
        b=p.chromium.launch(); ctx=b.new_context(accept_downloads=True, viewport={'width':1500,'height':950}); pg=ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.add_init_script("if(!localStorage.getItem('npmconsole:pomodoro-v1')) localStorage.setItem('npmconsole:pomodoro-v1', %s)" % json.dumps(json.dumps(pom)))
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(2000)
        pg.click('.tab-btn[data-tab="board"]'); pg.wait_for_timeout(400)
        idx = lambda: pg.evaluate("ROWS.map(r=>r[colIdx('Index')]).join(',')")
        n=pg.evaluate("ROWS.length"); base=idx(); print('order', base)
        # --- single row: to first / to last through the row buttons
        pg.locator('tbody tr').nth(2).locator('td.rowbtn span[title="Move to first row"]').click(); pg.wait_for_timeout(400)
        o1=idx().split(','); check('row buttons: third row moved to the top', o1[0]==base.split(',')[2] and len(o1)==n)
        pg.locator('tbody tr').first.locator('td.rowbtn span[title="Move to last row"]').click(); pg.wait_for_timeout(400)
        check('row button: first row moved to the bottom', idx().split(',')[-1]==o1[0])
        # --- bulk: tick rows 4 and 5 and move them to the top, keeping their order
        pg.evaluate("document.querySelectorAll('tbody .row-check, tbody input[type=checkbox]').length")
        before=idx().split(',')
        pg.evaluate("SELECTED.clear(); SELECTED.add(3); SELECTED.add(4); updateBulkBar()"); pg.wait_for_timeout(200)
        pg.click('#bulkToFirstBtn'); pg.wait_for_timeout(500)
        after=idx().split(',')
        check('bulk To top keeps the order of the picked rows', after[:2]==[before[3],before[4]] and len(after)==n and sorted(after)==sorted(before))
        pg.evaluate("SELECTED.clear(); SELECTED.add(0); SELECTED.add(1); updateBulkBar()"); pg.wait_for_timeout(200)
        b2=idx().split(','); pg.click('#bulkToLastBtn'); pg.wait_for_timeout(500)
        a2=idx().split(','); check('bulk To bottom', a2[-2:]==[b2[0],b2[1]] and len(a2)==n)
        # --- keyboard: Ctrl+Alt+Up / Down on the focused cell
        cell=pg.locator('div.cell[data-row-i="3"][data-col-i="3"]').first; moved_key=pg.evaluate("ROWS[3][colIdx('Index')]")
        cell.click(); pg.keyboard.press('Control+Alt+ArrowUp'); pg.wait_for_timeout(600)
        check('Ctrl+Alt+Up sends the focused row to the top', str(idx().split(',')[0])==str(moved_key))
        check('focus stays on that task', pg.evaluate("(document.activeElement.closest('.cell')||{dataset:{}}).dataset.rowI")=='0')
        pg.keyboard.press('Control+Alt+ArrowDown'); pg.wait_for_timeout(600)
        check('Ctrl+Alt+Down sends it to the bottom', str(idx().split(',')[-1])==str(moved_key))
        # --- context menu entries exist
        pg.locator('div.cell[data-row-i="2"]').first.click(button='right'); pg.wait_for_timeout(300)
        menu=pg.evaluate("Array.from(document.querySelectorAll('.cm-item, .ctx-item, [class*=cm] [role=menuitem], [role=menuitem]')).map(e=>e.textContent.trim())")
        check('context menu has the move entries', any('first row' in m for m in menu) and any('last row' in m for m in menu))
        pg.keyboard.press('Escape')
        # --- Pomodoro time report
        pg.evaluate("window.pomodoro.open && window.pomodoro.open('report')"); pg.wait_for_timeout(600)
        if not pg.locator('.po-tbl').count():
            pg.evaluate("void document.querySelector('[data-po-open], #pomoBtn, .po-open') && document.querySelector('[data-po-open], #pomoBtn, .po-open').click()"); pg.wait_for_timeout(500)
        txt = pg.evaluate("document.querySelector('.po-stats').innerText")
        print(txt[:700].replace('\n',' | '))
        check('report shows total 5.8 h (350 min logged)', '5.8 h' in txt)
        check('weekly bars drawn', pg.locator('.po-bar').count()>=3)
        # switch grouping to Task and period to everything
        pg.select_option('select[data-rep="by"]', 'Task'); pg.wait_for_timeout(300)
        pg.select_option('select[data-rep="span"]', 'all'); pg.wait_for_timeout(300)
        rows = pg.evaluate("Array.from(document.querySelectorAll('.po-tbl tr')).map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
        print(rows[:6])
        check('grouped per task with a total row', len(rows)>=4 and rows[-1].startswith('All'))
        with pg.expect_download() as dl:
            pg.click('[data-po="repcsv"]')
        pth=os.path.join(tempfile.gettempdir(),'report.csv'); dl.value.save_as(pth); csv=open(pth,encoding='utf-8-sig',newline='').read()
        print(csv[:300])
        lines=[l for l in csv.strip().split('\r\n')]
        check('CSV has header and data rows', lines[0].startswith('Week start,Task,Hours') and len(lines)>=4)
        tot=sum(float(l.split(',')[-2]) for l in lines[1:])
        check('CSV hours add up to 5.83', abs(tot-5.83)<0.05)
        check('no page errors '+str(errs[:2]), not errs)
        b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
