import subprocess, time, sys, json
from playwright.sync_api import sync_playwright
srv = subprocess.Popen([sys.executable,'server.py','8082'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1.5)
ok=True
def check(n,c):
    global ok; print(('  ok  ' if c else 'FAIL  ')+n); ok=ok and bool(c)
SHIM = """
window.__dir = {};
window.desktop = { syncFolder: {
  pick: async () => 'D:\\\\Sync\\\\TaskProgress',
  list: async (d) => ({ names: Object.keys(window.__dir).filter(n => /\\.tpsync$/.test(n)) }),
  read: async (d, n) => ({ text: n in window.__dir ? window.__dir[n] : null }),
  write: async (d, n, t) => { window.__dir[n] = t; return { ok: true }; } } };
"""
try:
    with sync_playwright() as p:
        b=p.chromium.launch(); pg=b.new_context(viewport={'width':1500,'height':950}).new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.add_init_script(SHIM)
        pg.goto('http://localhost:8082/index.html'); pg.wait_for_timeout(2000)
        pg.evaluate("void appSync.open()"); pg.wait_for_selector('#syncModal')
        tabs = pg.evaluate("Array.from(document.querySelectorAll('#syTabs button')).map(b=>b.textContent)")
        print('tabs:', tabs)
        check('Syncthing folder tab is offered', 'Syncthing folder' in tabs)
        pg.click('#syTabs button[data-m="folder"]')
        check('folder pane visible', pg.evaluate("getComputedStyle(document.querySelector('.sy-pane[data-p=folder]')).display")!='none')
        pg.click('#syFolderPick'); pg.wait_for_timeout(300)
        check('Choose… fills the folder', pg.input_value('#syFolder')=='D:\\Sync\\TaskProgress')
        pg.check('#syOn'); pg.fill('#syPass','my-sync-passphrase')
        pg.click('#sySave'); pg.wait_for_timeout(2500)
        files = pg.evaluate("Object.keys(window.__dir)")
        print('files:', files)
        check('one own .tpsync file was written', len(files)==1 and files[0].endswith('.tpsync'))
        check('content is encrypted', 'DT analysis' not in pg.evaluate("Object.values(window.__dir)[0]") and '"e"' in pg.evaluate("Object.values(window.__dir)[0]"))
        st = pg.evaluate("appSync.status()"); print('status:', st.get('state'), st.get('text'))
        check('status is OK', st.get('state')=='ok')
        check('no page errors '+str(errs[:2]), not errs)
        b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
