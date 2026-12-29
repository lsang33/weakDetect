"""Check a real cached release updating to a new build on one isolated origin."""
import json
import os
import re
from pathlib import Path
from threading import Thread
import unittest

from playwright.sync_api import sync_playwright
import mobile_offline as site

BEFORE = Path(os.environ['WEAKDETECT_PREVIOUS']).resolve()
AFTER = site.BUILD
FIXTURE = Path(__file__).resolve().parents[1] / 'docs/fixtures/two-questions.json'


def version(path):
    html = (path / 'index.html').read_text()
    return re.search(r'name="weakdetect-version" content="([^"]+)"', html)[1]


class Upgrade(unittest.TestCase):
    def exercise(self, engine):
        site.BUILD = BEFORE
        self.addCleanup(setattr, site, 'BUILD', AFTER)
        server = site.LocalServer(('127.0.0.1', 0), site.Preview)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}/weakDetect/'
        errors = []
        with sync_playwright() as pw:
            browser = getattr(pw, engine).launch()
            p = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
            p.set_default_timeout(20000)
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.goto(base+'settings')
            p.wait_for_function("navigator.serviceWorker.controller?.state === 'activated'")
            p.get_by_text('当前 v'+version(BEFORE), exact=True).wait_for()
            with p.expect_file_chooser() as chooser:
                p.get_by_text('增量导入合并（JSON）', exact=True).click()
            chooser.value.set_files(FIXTURE)
            p.get_by_text('确认合并', exact=True).click()
            p.get_by_text('✅').first.wait_for()

            def snapshot():
                with p.expect_download() as dl:
                    p.get_by_text('下载备份到本地（JSON）', exact=True).click()
                return json.loads(dl.value.path().read_text())['mistakes']

            old = snapshot()
            self.assertEqual(len(old), 2)
            site.BUILD = AFTER
            p.get_by_role('button', name='检查应用更新').click()
            p.get_by_text('当前 v'+version(AFTER), exact=True).wait_for()
            self.assertEqual(snapshot(), old)
            p.get_by_text('收录', exact=True).click()
            p.get_by_text('把试题存成文字', exact=True).wait_for()
            server.shutdown()
            server.server_close()
            p.reload()
            p.get_by_text('把试题存成文字', exact=True).wait_for()
            self.assertEqual(errors, [])
            browser.close()

    def test_chromium(self):
        self.exercise('chromium')

    def test_webkit(self):
        self.exercise('webkit')


if __name__ == '__main__':
    unittest.main(verbosity=2)
