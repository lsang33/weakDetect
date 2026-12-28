"""Optional end-to-end run using 100 synthetic one-second screens and 20 simulated paper pages. Requires ffmpeg."""
import time
import unittest
import browser


class WholeRecording(browser.BrowserTests):
    def test_paper(self):
        self.fake_camera()
        self.scanner(expected=20)
        self.click('纸卷连扫')
        self.click('开始连扫')
        start = time.perf_counter()
        for i in range(1,21):
            self.page.evaluate(f'paint({i})')
            self.wait(f'已存 {i} 张')
            self.page.wait_for_timeout(220)
        self.click('核对')
        self.wait('已存 20 张 · 预计 20 张')
        print(f'20 simulated pages, {time.perf_counter()-start:.1f}s')
        self.click('完成并查看本卷')
        self.wait('本卷已存 20 张')
        self.assertEqual(self.calls, [])
        self.assertEqual(len(self.dump()['originals']),20)

    def test_hundred(self):
        page = self.page
        page.set_viewport_size({'width': 1024, 'height': 768})
        self.scanner(expected=100)
        clip = self.recording([(i, 10) for i in range(1, 101)])
        page.locator('input[accept="video/*"]').set_input_files(clip)
        self.wait('开始提取')
        self.select_region()
        start = time.perf_counter()
        self.click('开始提取')
        page.get_by_text('核对整卷', exact=True).wait_for(timeout=150000)
        elapsed = time.perf_counter() - start
        self.snap('hundred')
        self.click('完成并查看本卷')
        self.wait('本卷已存')
        data = self.dump()
        scans = sorted((r['scan'] for r in data['inbox']), key=lambda r:r['seconds'])
        numbers = [r.get('number') for r in scans]
        print(f'100s clip, 640x480, {elapsed:.1f}s extraction, {len(scans)} frames, '
              f'{len(set(numbers)-{None})} distinct numbers, {len(self.calls)} AI requests')
        self.assertEqual(len(self.calls), 0)
        self.assertEqual(len(data['originals']), 100)
        self.assertEqual(numbers, list(range(1, 101)))


if __name__ == '__main__':
    unittest.main(defaultTest=['WholeRecording.test_hundred','WholeRecording.test_paper'])
