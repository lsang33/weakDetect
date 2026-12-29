"""Run against a production build with WEAKDETECT_BUILD=... python3 tests/pwa_update.py."""
import mimetypes
import os
import re
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(os.getenv('WEAKDETECT_BUILD', 'dist')).resolve()
HTML = (ROOT / 'index.html').read_bytes()
VERSION = re.search(rb'name="weakdetect-version" content="([^"]+)"', HTML)[1]
ENTRY = re.search(rb'src="/weakDetect/(assets/index-[^"]+.js)"', HTML)[1]
NEXT = b'assets/index-test.js'
# Serve the same application as a second release, with new entry and cache keys.
FUTURE = HTML.replace(ENTRY, NEXT).replace(b'content="'+VERSION+b'"', b'content="9.9.9"')
WORKER = (ROOT / 'sw.js').read_bytes().replace(ENTRY, NEXT)
WORKER = re.sub(rb'(url:"index.html",revision:")[a-z0-9]+', rb'\g<1>next', WORKER)


class TestSite(ThreadingHTTPServer):
    request_queue_size = 64


class Server(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def do_GET(self):
        key = self.path.split('?')[0].removeprefix('/weakDetect/')
        if key in ('settings', ''):
            key = 'index.html'
        if self.server.offline and '?wd_update=' in self.path:
            return self.send_error(503)
        if self.server.new and key == 'sw.js':
            data = WORKER
        elif self.server.new and key == 'index.html':
            data = FUTURE
        elif self.server.new and key == NEXT.decode():
            self.server.gate.wait(12)
            if self.server.broken:
                return self.send_error(503)
            data = (ROOT / ENTRY.decode()).read_bytes()
        else:
            path = (ROOT / key).resolve()
            if not path.is_relative_to(ROOT) or not path.is_file() or '.git' in path.parts:
                return self.send_error(404)
            data = path.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', mimetypes.guess_type(key)[0] or 'application/octet-stream')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class UpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = getattr(pw, os.getenv('ENGINE', 'chromium')).launch()
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        s = self.server = TestSite(('127.0.0.1', 0), Server)
        s.new = s.offline = s.broken = False
        s.gate = threading.Event()
        threading.Thread(target=s.serve_forever, daemon=True).start()
        self.addCleanup(s.server_close)
        self.addCleanup(s.shutdown)
        p = self.p = self.browser.new_page(viewport={'width':390, 'height':844}, is_mobile=True, has_touch=True)
        self.addCleanup(p.context.close)
        self.addCleanup(s.gate.set)
        p.set_default_timeout(20000)
        p.on('pageerror', lambda error: print(error, flush=True))
        p.on('requestfailed', lambda r: print(r.url, r.failure, flush=True))
        p.goto(f'http://127.0.0.1:{s.server_port}/weakDetect/settings')
        p.wait_for_function("navigator.serviceWorker.controller?.state === 'activated'")
        self.button = p.get_by_role('button', name='检查应用更新')
        self.button.wait_for()
        p.evaluate("localStorage.setItem('test_marker','kept')")
        self.loads = []
        p.on('framenavigated', lambda frame: self.loads.append(frame.url))

    def assert_updated(self):
        self.p.get_by_text('错题集 · v9.9.9', exact=True).wait_for()
        self.assertEqual(len(self.loads), 1)
        self.assertEqual(self.p.evaluate("localStorage.getItem('test_marker')"), 'kept')
        self.assertTrue(self.p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))

    def test_slow_install(self):
        self.server.new = True
        self.button.click()
        self.p.get_by_text('正在下载并安装').wait_for()
        self.p.wait_for_timeout(1100)  # Longer than the old premature 500 ms reload.
        self.assertEqual(self.loads, [])
        self.assertTrue(self.button.is_disabled())
        self.server.gate.set()
        self.assert_updated()

    def test_stale_tab_after_background_upgrade(self):
        self.server.new = True
        self.server.gate.set()
        self.p.evaluate("""async()=>{const r=await navigator.serviceWorker.getRegistration()
            const changed=new Promise(done=>navigator.serviceWorker.addEventListener('controllerchange',()=>done(true),{once:true}))
            await r.update();return changed}""")
        self.button.click()
        self.assert_updated()

    def test_failed_install_retry(self):
        self.server.new = self.server.broken = True
        self.server.gate.set()
        self.button.click()
        self.p.get_by_text('安装失败').wait_for()
        self.assertEqual(self.loads, [])
        self.server.broken = False
        self.button.click()
        self.assert_updated()

    def test_network_failure_and_same_version(self):
        self.server.offline = True
        self.button.click()
        self.p.get_by_text('无法读取版本信息').wait_for()
        self.server.offline = False
        self.button.click()
        self.p.get_by_text('已是最新版本').wait_for()
        self.assertEqual(self.loads, [])

    def test_leave_settings(self):
        self.server.new = True
        self.button.click()
        self.p.get_by_text('正在下载并安装').wait_for()
        self.p.get_by_text('收录', exact=True).click()
        self.p.get_by_text('把试题存成文字', exact=True).wait_for()
        self.loads.clear()
        self.server.gate.set()
        self.p.wait_for_function("async()=>!(await navigator.serviceWorker.getRegistration()).installing")
        self.p.wait_for_timeout(500)
        self.assertEqual(self.loads, [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
