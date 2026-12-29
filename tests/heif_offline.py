"""Optional local HEIC fixture, never copied into the repository or a deployment."""
import json
import os
from pathlib import Path
import unittest

import mobile_offline as offline


@unittest.skipUnless(os.getenv("WEAKDETECT_HEIC"), "set WEAKDETECT_HEIC to a photographed paper")
class HeifTests(offline.LocalTests):
    def scenario(self, name, width):
        fixture = Path(os.environ["WEAKDETECT_HEIC"])
        p = self.start(name, width)
        p.goto(self.base + 'bank')
        p.set_default_timeout(60000)
        p.get_by_text('本机识别',exact=True).click()
        p.get_by_label('选择相册图片').set_input_files(fixture)
        p.locator('.bk-save, [role=alert]').first.wait_for()
        self.assertFalse(p.locator('[role=alert]').count(), p.locator('[role=alert]').all_text_contents())
        self.assertTrue(p.locator('.bk-entry').count())
        print(name, 'review', p.locator('.bk-save').inner_text(), flush=True)
        p.locator('.bk-entry button').first.click()
        p.get_by_text('对照本页照片', exact=True).click()
        image = p.get_by_alt_text('本次导入的临时照片')
        image.wait_for()
        dims = image.evaluate('async i=>{await i.decode();return [i.naturalWidth,i.naturalHeight]}')
        self.assertTrue(all(n>0 for n in dims))
        print(name, 'preview size', dims, flush=True)
        p.goto(self.base+'settings')
        with p.expect_download() as dl:
            p.get_by_text('下载备份到本地（JSON）',exact=True).click()
        data = json.loads(dl.value.path().read_text())
        self.assertEqual(data['originals'], [])
        self.assertNotIn('data:image/', json.dumps(data))
        self.assertEqual(len(data['bankDrafts']), 1)
        self.assertTrue(any(item['raw'] for item in data['bankDrafts'][0]['rows']))
        print(name, 'numbers', [q['number'] for q in data['bankDrafts'][0]['rows']], flush=True)
        p.goto(self.base+'log')
        p.get_by_text('拍照识题',exact=True).click()
        p.locator('input[accept^="image/*"]:not([multiple]):not([capture])').last.set_input_files(fixture)
        img = p.locator('.ReactCrop img')
        img.wait_for()
        self.assertEqual(img.evaluate('async i=>{await i.decode();return [i.naturalWidth,i.naturalHeight]}'), dims)
        self.assertEqual(self.bad, [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
