"""Isolated touch-sized Chromium & WebKit tests. No AI keys or external uploads."""
import base64
import json
import os
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import time
import unittest
from playwright.sync_api import sync_playwright

BUILD = Path(os.environ['WEAKDETECT_BUILD']).resolve()


class LocalServer(ThreadingHTTPServer):
    request_queue_size = 64


class Preview(SimpleHTTPRequestHandler):
    def translate_path(self,path):
        name=path.split('?')[0].removeprefix('/weakDetect/')
        file=(BUILD/name).resolve()
        return str(file if file.is_relative_to(BUILD) and file.is_file() else BUILD/'index.html')

    def log_message(self, *args):
        pass
SHOTS = os.getenv('INTAKE_SHOTS')


class LocalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.addClassCleanup(cls.pw.stop)

    def start(self, name, width):
        server = LocalServer(('127.0.0.1',0),Preview)
        base = f'http://127.0.0.1:{server.server_port}/weakDetect/'
        Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        browser = getattr(self.pw,name).launch(headless=True)
        self.addCleanup(browser.close)
        self.engine = name
        page = browser.new_page(viewport={'width':width,'height':844}, is_mobile=True,
                                device_scale_factor=1, has_touch=True, locale='zh-CN')
        self.page = page
        self.bad = []
        page.set_default_timeout(16000)
        page.on('pageerror',lambda e: print(name, 'error',str(e)[:230],flush=True))
        page.context.on('request',lambda r: self.bad.append(r.method) if
                        (r.url.startswith('http') and not r.url.startswith(base)) or r.method=='POST' else None)
        self.base = base
        page.goto(base+'inbox')
        page.get_by_text('整卷自动扫描',exact=True).wait_for()
        page.wait_for_function("navigator.serviceWorker.controller !== null")
        page.get_by_text('离线识别包已就绪').wait_for()
        # Turn off the actual local origin. Playwright's WebKit offline
        # emulation can block blob: URLs and Service Worker fetches as well.
        server.shutdown()
        server.server_close()
        if name=='chromium':page.context.set_offline(True)
        page.reload()
        page.get_by_text('整卷自动扫描',exact=True).wait_for()
        return page

    def snap(self, label):
        if SHOTS:
            self.page.screenshot(path=str(Path(SHOTS)/(self.engine+'-'+label+'.png')))
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))

    def data(self):
        return self.page.evaluate("""()=>new Promise((resolve,reject)=>{
          const db=indexedDB.open('ExamMistakeDB')
          db.onsuccess=()=>{
            const store=db.result.transaction('inbox').objectStore('inbox')
            const req=store.getAll()
            req.onsuccess=()=>{resolve(req.result.map(row=>row.drafts)); db.result.close()}
            req.onerror=()=>reject(req.error)
          }
        })""")

    def image(self):
        base64image=self.page.evaluate("""()=>{
          const c=document.createElement('canvas')
          c.width=1050;c.height=690
          const g=c.getContext('2d')
          g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height)
          g.fillStyle='#111'
          g.font='42px Arial'
          const text=['1. 下面哪个城市是中国的首都？','A. 北京','B. 上海','C. 广州','D. 深圳']
          text.forEach((s,i)=>g.fillText(s,64,103+i*118))
          return c.toDataURL().split(',')[1]
        }""")
        return dict(name='test.png',mimeType='image/png',buffer=base64.b64decode(base64image))

    def scenario(self,name,width):
        p=self.start(name,width)
        p.locator('input[multiple]').set_input_files(self.image())
        p.get_by_text('已存入').first.wait_for()
        print(name,p.locator('[role=status]').first.inner_text()[:140],flush=True)
        self.assertIn('已存入 1 页',p.locator('body').inner_text())
        self.snap('entry')
        p.get_by_label('本机提取科目').select_option('common_knowledge')
        start=time.perf_counter()
        p.get_by_text('本机提取 1 页',exact=True).click()
        p.locator('.device-progress[open]').wait_for(state='detached',timeout=45000)
        print(name,'offline OCR seconds',round(time.perf_counter()-start,2),flush=True)
        self.snap('done')
        drafts=self.data()
        print(name,'drafts',len(drafts[0]),flush=True)
        self.assertEqual(self.bad,[])
        self.assertEqual(len(drafts[0]),1)
        draft=drafts[0][0]
        self.assertEqual(draft['local']['kind'],'image')
        self.assertIn('北京',draft['questionStem'].replace(' ',''))
        self.assertEqual(draft['module'],'common_knowledge')
        p.get_by_text('待确认 · 1 题',exact=True).click()
        self.snap('expanded')
        p.reload()
        p.get_by_text('待确认 · 1 题',exact=True).wait_for()
        p.get_by_text('待确认 · 1 题',exact=True).click()
        p.get_by_text('查看原图',exact=True).click()
        p.get_by_alt_text('题目原图').wait_for()
        p.wait_for_function("document.querySelector('img[alt=题目原图]')?.naturalWidth>0")
        p.goto(self.base+'settings')
        with p.expect_download() as dl:
            p.get_by_text('下载备份到本地（JSON）',exact=True).click()
        backup=json.loads(dl.value.path().read_text())
        self.assertEqual(backup['inbox'][0]['drafts'][0]['local']['kind'],'image')
        self.assertTrue(backup['originals'][0]['image'].startswith('data:image/png;base64,'))
        p.goto(self.base+'log')
        p.get_by_text('拍照识题',exact=True).click()
        self.assertEqual(p.get_by_text('本机识别',exact=True).get_attribute('aria-pressed'),'true')
        p.locator('input[accept^="image/*"]:not([multiple]):not([capture])').last.set_input_files(self.image())
        p.get_by_text('免裁切直识',exact=True).click()
        p.get_by_text('识别完成，请核对自动填写的内容').wait_for(timeout=35000)
        self.assertIn('北京',p.locator('textarea').first.input_value().replace(' ',''))
        self.assertEqual(self.bad,[])
        # A clean origin must restore image bytes as well as editable text.
        restored=self.start(name,width)
        restored.goto(self.base+'settings')
        with restored.expect_file_chooser() as f:
            restored.get_by_text('增量导入合并（JSON）',exact=True).click()
        f.value.set_files(dict(name='saved.json',mimeType='application/json',
                               buffer=json.dumps(backup).encode()))
        restored.get_by_text('确认合并',exact=True).click()
        restored.get_by_text('✅').first.wait_for()
        restored.goto(self.base+'inbox')
        restored.get_by_text('待确认 · 1 题',exact=True).click()
        restored.get_by_text('查看原图',exact=True).click()
        restored.wait_for_function("document.querySelector('img[alt=题目原图]')?.naturalWidth>0")
        self.assertEqual(self.bad,[])

    def test_chromium(self):
        self.scenario('chromium',393)

    def test_webkit(self):
        self.scenario('webkit',375)

if __name__=='__main__':
    unittest.main(verbosity=2)
