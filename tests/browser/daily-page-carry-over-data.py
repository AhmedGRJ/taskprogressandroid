import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
try:
    with sync_playwright() as p:
        b=p.chromium.launch(); pg=b.new_page(viewport={'width':1400,'height':900}); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(2000)
        r = pg.evaluate("""async()=>{
          const keys = Object.keys(window.planner||{});
          const dd = await window.planner.dayData(Date.now(), 4);
          return {keys, hasDD: !!dd, carry: dd ? dd.days.map(d=>d.carry.map(c=>c.title+'|'+c.today)) : null};
        }""")
        print(r); print('errors', errs); b.close()
finally: srv.terminate()
