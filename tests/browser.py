"""Offline production regression suite. Run npm run preview -- --host 127.0.0.1 --port 43187 first."""
import base64
import shutil
import subprocess
import tempfile
import time
import json
import os
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:" + str(int(os.getenv("WEAKDETECT_PORT", "43187"))) + "/weakDetect/"


def sample(count=2):
    data = json.loads((ROOT / 'docs/fixtures/two-questions.json').read_text())
    template = data['mistakes'][0]
    data['mistakes'] = data['mistakes'][:count]
    for i in range(3, count + 1):
        data['mistakes'].append(dict(template, id=f'demo-{i}', questionStem=f'样题{i}',
                                     createdAt=f'2026-12-{min(i,28):02}T08:00:00.000Z'))
    return data


class BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(headless=True)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.calls = []
        self.invalid = False
        self.page = self.browser.new_page(viewport={'width': 412, 'height': 900},
                                          service_workers='block')
        self.addCleanup(self.page.context.close)
        self.page.set_default_timeout(4500)
        self.page.route('**/*', self.route)

    def route(self, route):
        req = route.request
        if req.url.startswith(BASE):
            return route.continue_()
        headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
                   'Access-Control-Allow-Methods': 'POST'}
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers=headers)
        if req.method != 'POST' or not req.url.startswith(('https://dashscope.aliyuncs.com/',
                                                           'https://api.deepseek.com/')):
            return route.abort()
        data = req.post_data_json
        self.calls.append(data)
        if len(self.calls) == getattr(self, 'fail_call', 0):
            return route.fulfill(json={'choices': [{'message': {'content': 'bad response'}}]}, headers=headers)
        msg = {'aiAnswer': 'A', 'solution': '答案是A', 'knowledgePoint': '加法'}
        text = 'invalid' if self.invalid else json.dumps(msg)
        if 'multimodal' in req.url:
            ocr = getattr(self, 'ocr', dict(module='常识判断', correctAnswer='A', questionStem='模拟识别 A. 是 B. 否'))
            result = {'output': {'choices': [{'message': {'content': [{'text': json.dumps(ocr)}]}}]}}
        elif 'deepseek' in req.url:
            prompt = data['messages'][0]['content']
            if prompt.startswith('请为以下公考错题做简短归因'):
                items = json.loads(prompt.split('\n')[-1])
                text = json.dumps({'items': [dict(index=q['index'], tag='单位', cause='漏看单位',
                                                  action='核对单位') for q in items]})
            elif data['messages'][0]['role'] == 'user':
                text = json.dumps({'summary': '模拟报告', 'patterns': [{
                    'pattern': '粗心', 'cause': '漏看条件', 'relatedMistakeIds': ['#1']}]})
            result = {'choices': [{'message': {'content': text}}]}
        else:
            result = {'output': {'text': text}}
        route.fulfill(json=result, headers=headers)

    def go(self, path):
        self.page.goto(BASE + path, wait_until='networkidle')
        self.assertNotIn('App Crashed', self.page.locator('body').inner_text())

    def click(self, label):
        self.page.get_by_text(label, exact=True).first.click()

    def wait(self, label):
        self.page.get_by_text(label).first.wait_for()

    def load(self, data, confirm=True):
        self.go('settings')
        with self.page.expect_file_chooser() as f:
            self.click('增量导入合并（JSON）')
        f.value.set_files(dict(name='sample.json', mimeType='application/json',
                               buffer=json.dumps(data).encode()))
        if confirm:
            self.click('确认合并')
            self.wait('✅')

    def dump(self):
        self.go('settings')
        with self.page.expect_download() as download:
            self.click('下载备份到本地（JSON）')
        return json.loads(download.value.path().read_text())

    def keys(self):
        self.page.evaluate("""() => {
            localStorage.setItem('dashscope_key', 'mock')
            localStorage.setItem('deepseek_key', 'mock')
        }""")

    def start(self, exam=False):
        self.load(sample())
        self.go('review')
        if exam:
            self.click('考试模式')
        self.page.get_by_text('开始作答').click()

    def test_practice_history_and_star(self):
        self.start()
        self.click('选择 A')
        self.click('确认作答')
        self.click('收藏')
        self.wait('已收藏')
        self.click('下一题')
        self.click('选择 B')
        self.click('确认作答')
        self.click('上一题')
        self.wait('回答正确')
        self.click('下一题')
        self.wait('批改纠错')
        self.click('完成交卷')
        self.wait('50%')
        self.click('逐题回顾')
        self.wait('仅错题 (1)')
        self.go('review')
        self.click('50%')
        self.click('返回成绩')
        self.wait('逐题回顾')
        data = self.dump()
        self.assertEqual([m['reviewCount'] for m in data['mistakes']], [1, 1])
        self.assertEqual(sum(bool(m.get('starred')) for m in data['mistakes']), 1)
        record, = data['practiceRecords']
        self.assertEqual(record['questionIds'], [r['questionId'] for r in record['results']])
        self.assertEqual([r['userAnswer'] for r in record['results']], ['A', 'B'])

    def test_missing_and_misaligned(self):
        data = sample()
        rec = dict(id='old', questionIds=['deleted', 'demo-2'], mode='practice',
                   createdAt=data['exportedAt'], results=[
                       dict(userAnswer='A', correct=True, timeMs=1200),
                       dict(userAnswer='B', correct=False, timeMs=1500)])
        data['practiceRecords'] = [rec, dict(rec, id='bad', questionIds=['demo-1'])]
        self.load(data)
        self.go('review')
        self.page.get_by_text('数据异常').click()
        self.wait('无法对应')
        self.assertEqual(self.page.get_by_text('无法对应').count(), 2)
        self.go('review')
        self.click('刷题')
        self.wait('原题已删除')
        self.wait('样题2')
        self.wait('你的答案：B')

    def test_exam_deselect(self):
        self.start(exam=True)
        self.click('选择 A')
        self.click('下一题')
        self.click('上一题')
        self.click('已选中')
        self.click('交卷评分')
        self.wait('已答 0/2')
        self.click('确定交卷')
        self.wait('逐题回顾')
        data = self.dump()
        self.assertEqual([r['userAnswer'] for r in data['practiceRecords'][0]['results']], ['', ''])
        self.assertEqual([q['reviewCount'] for q in data['mistakes']], [0, 0])

    def test_queued_diagnosis_and_retry(self):
        self.load(sample())
        self.keys()
        self.go('mistakes')
        self.invalid = True
        self.click('后台一键诊断')
        self.wait('失败 2 题')
        self.assertTrue(all(not m.get('quickDiagnosis') for m in self.dump()['mistakes']))
        self.invalid = False
        self.go('mistakes')
        self.page.locator('input').first.fill('样题1')
        self.wait('1 / 2')
        self.click('后台一键诊断')
        self.wait('成功 1 题')
        self.assertEqual(len(self.calls), 3)
        self.assertEqual([bool(m.get('quickDiagnosis')) for m in self.dump()['mistakes']], [True, False])

    def test_prompt_styles(self):
        self.load(sample())
        self.keys()
        for model in ['qwen', 'deepseek']:
            self.page.evaluate('m => localStorage.setItem("diag_model", m)', model)
            self.go('mistakes/demo-1')
            for style, name in [('compact', '精炼'), ('detailed', '详细'), ('free', '自由')]:
                self.click(name)
                self.click('重新 AI 诊断' if self.calls else 'AI 诊断这道题')
                self.wait('重新 AI 诊断')
                req = self.calls[-1]
                content = req.get('input', req)['messages'][0]['content']
                self.assertIn((ROOT / f'src/prompts/{style}.txt').read_text().strip(), content)
                self.assertNotIn('base64,', content)

    def test_report_ids(self):
        data = sample(3)
        data['mistakes'][2]['questionStem'] += '材料' * 600 + '末尾选项'
        self.load(data)
        self.keys()
        self.go('batch')
        self.page.get_by_role('button', name='分析', exact=True).click()
        self.click('#1')
        self.wait('样题3')
        self.assertIn('末尾选项', self.calls[0]['messages'][0]['content'])
        self.load({'mistakes': sample(4)['mistakes'][-1:]})
        self.go('batch')
        self.click('查看')
        self.click('#1')
        self.wait('样题3')

    def test_ocr(self):
        self.go('log')
        self.keys()
        self.click('拍照识题')
        self.click('云端识别')
        self.page.locator('input[multiple]').set_input_files(
            [ROOT / 'public/icon-192.png', ROOT / 'public/icon-512.png'])
        self.click('保存所选（2 道）')
        self.wait('已保存 2 道题')
        self.assertEqual([m['module'] for m in self.dump()['mistakes']], ['common_knowledge'] * 2)

    def test_merge_and_rollback(self):
        data = sample()
        data['mistakes'][0]['notes'] = '2026-12-06T00:00:00.000Z 记笔记'
        self.load(data)
        self.load(data)
        self.assertEqual(self.dump()['mistakes'], data['mistakes'])
        bad = sample(3)
        bad['mistakes'].append(bad['mistakes'][0])
        self.load(bad, False)
        self.wait('格式错误')
        self.assertEqual(self.dump()['mistakes'], data['mistakes'])
        extra = sample(3)
        extra['reviewPlans'] = [dict(id='r', date='2026-12-27', items=[])]
        self.load(extra, False)
        self.wait('确认合并')
        # 在隔离测试库中模拟第二张非空表写入失败。
        self.page.evaluate("""() => {
            const put = IDBObjectStore.prototype.put
            IDBObjectStore.prototype.put = function(...args) {
                if (this.name === 'reviewPlans') throw new Error('simulated write failure')
                return put.apply(this, args)
            }
        }""")
        self.click('确认合并')
        self.wait('回滚')
        self.assertEqual(self.dump()['mistakes'], data['mistakes'])

    def test_daily_partial_and_analytics(self):
        data = sample()
        for item in data['mistakes']:
            item['createdAt'] = '2020-01-01T00:00:00.000Z'
            item['correctAnswer'] = '对'
        self.load(data)
        self.go('review')
        self.page.get_by_text('开始复习 2 题').click()
        self.click('选择 对')
        self.click('确认作答')
        self.wait('回答正确')
        self.go('review')
        self.wait('未完成')
        self.wait('开始复习 1 题')
        self.go('analytics')
        self.wait('重练正确率')
        self.wait('100%')
        data = self.dump()
        self.assertEqual(data['practiceRecords'][0]['plannedCount'], 2)
        self.assertEqual(len(data['practiceRecords'][0]['results']), 1)

    def test_edit_point_and_invalidate(self):
        self.load(sample())
        self.keys()
        self.go('mistakes/demo-1')
        self.click('AI 诊断这道题')
        self.wait('重新 AI 诊断')
        self.click('编辑考点')
        self.page.get_by_label('知识点', exact=True).fill('数学基础')
        self.click('保存题目修改')
        self.wait('已保存')
        self.click('点击编辑')
        self.page.get_by_placeholder('点击输入题目原文...').fill('新题干')
        self.click('保存题目修改')
        self.wait('AI 诊断这道题')
        first = self.dump()['mistakes'][0]
        self.assertEqual(first['knowledgePoint'], '数学基础')
        self.assertEqual(first['questionStem'], '新题干')
        self.assertFalse(first.get('quickDiagnosis'))

    def test_legacy_report_and_missing_id(self):
        data = sample(3)
        data['moduleAnalyses'] = [dict(id='report', createdAt=data['exportedAt'],
            module='quantitative', summary='历史', patterns=[
                dict(pattern='旧模式', cause='旧原因', relatedMistakeIds=['#1'])])]
        self.load(data)
        self.go('batch')
        self.click('查看')
        self.wait('旧报告未保存题目关联')
        self.assertTrue(self.page.get_by_text('#1', exact=True).first.is_disabled())

    def snap(self, name):
        if os.getenv('INTAKE_SHOTS'):
            self.page.screenshot(path=os.getenv('INTAKE_SHOTS')+'/'+name+'.png')


    def scanner(self, title='行测练习', expected=0):
        self.go('inbox')
        self.click('整卷自动扫描')
        self.page.get_by_placeholder('留空按时间命名').fill(title)
        if expected:
            self.page.get_by_placeholder('选填', exact=True).fill(str(expected))
        self.snap('choices')

    def fake_camera(self):
        self.page.add_init_script("""
        let c=document.createElement('canvas')
        c.width=600; c.height=810
        let ctx=c.getContext('2d')
        window.paint = n => {
          ctx.fillStyle='#fff';ctx.fillRect(0,0,600,810)
          if (n) {
            ctx.fillStyle='#191c26'
            ctx.font='bold 24px Arial'
            ctx.fillText('行政职业能力测验     第 '+n+' 页',130,52)
            for(let row=0;row<7;row++){
              ctx.font='20px Arial'
              const y=100+row*98+(n%4)*9
              ctx.fillText((n*7+row)+'. 练习样题，以下哪个选项符合条件？',36,y)
              ctx.fillText('A. 北京       B. 上海       C. 天津       D. 重庆',65,y+36)
              ctx.fillRect(40,y+60,100+(row*44+n*57)%380,2)
            }
          }
        }
        window.paint(0)
        navigator.mediaDevices.getUserMedia=async options=>{
          window.constraints=options
          window.fakeStream=c.captureStream(10)
          window.draw=setInterval(()=>ctx.drawImage(c,0,0),80)
          return window.fakeStream
        }""")

    def test_scan_camera(self):
        self.fake_camera()
        self.scanner(expected=2)
        self.click('纸卷连扫')
        self.click('开始连扫')
        self.wait('未检测到足够的文字')
        self.page.evaluate('paint(1)')
        self.wait('已存 1 张')
        self.snap('camera')
        self.page.wait_for_timeout(1300)
        self.wait('已存 1 张')
        self.page.evaluate('paint(2)')
        self.wait('已存 2 张')
        self.click('核对')
        self.page.get_by_alt_text('查看第 1 张扫描图').click()
        self.click('重拍本页')
        self.page.evaluate('paint(3)')
        self.page.wait_for_timeout(250)
        self.click('替换本页')
        self.wait('核对整卷')
        self.click('完成并查看本卷')
        self.wait('本卷已存 2 张')
        self.assertEqual(self.page.evaluate('fakeStream.getVideoTracks()[0].readyState'), 'ended')
        self.assertFalse(self.page.evaluate('constraints.audio'))
        self.assertEqual(self.calls, [])
        data = self.dump()
        self.assertEqual(len(data['originals']), 2)
        self.assertEqual(sorted(x['scan']['order'] for x in data['inbox']), [1,2])
        self.assertEqual(len({x['batch'] for x in data['inbox']}), 1)

    def test_scan_interrupt(self):
        self.fake_camera()
        self.scanner()
        self.click('纸卷连扫')
        self.page.evaluate('paint(1)')
        self.click('开始连扫')
        self.wait('已存 1 张')
        self.page.evaluate("window.dispatchEvent(new Event('pagehide'))")
        self.wait('重新打开相机')
        self.assertEqual(self.page.evaluate('fakeStream.getVideoTracks()[0].readyState'), 'ended')
        self.page.keyboard.press('Escape')
        self.wait('本卷已存 1 张')
        self.go('inbox')
        self.wait('行测练习 · 第 1 页')
        self.click('继续核对本卷')
        self.click('返回扫描')
        self.click('重新打开相机')
        self.page.evaluate('paint(2)')
        self.click('开始连扫')
        self.wait('已存 2 张')
        self.click('核对')
        self.page.get_by_alt_text('查看第 1 张扫描图').click()
        self.page.once('dialog', lambda d: d.accept())
        self.click('删除本图')
        self.wait('已存 1 张')
        self.click('完成并查看本卷')
        self.wait('行测练习 · 第 2 页')
        self.assertEqual(self.calls, [])
        data=self.dump()
        self.assertEqual(len(data['originals']),1)
        self.assertEqual(data['inbox'][0]['scan']['order'],2)

    def test_scan_answer_compare(self):
        self.fake_camera()
        self.scanner(expected=3)
        self.click('纸卷连扫')
        self.wait('开始连扫')
        for n in [1,2,3]:
            self.page.evaluate(f'paint({n})')
            self.page.wait_for_timeout(300)
            self.click('手动拍摄')
            self.wait(f'已存 {n} 张')
        self.click('核对')
        self.click('完成并查看本卷')
        self.wait('本卷已存 3 张')
        self.keys()
        self.ocr = [{'number': 1,'answer':'C'}, {'number': 2,'answer':'D'}]
        self.click('行测练习 · 第 2 页')
        self.click('识别我的答题卡')
        self.wait('答题卡 · 已识别')
        self.ocr = [{'number': 1,'answer':'B'}, {'number': 2,'answer':'D'}, {'number':3,'answer':'A'}]
        self.click('行测练习 · 第 3 页')
        self.page.get_by_text('识别为答案页',exact=True).last.click()
        self.wait('答案页 · 已识别')
        self.ocr = [{'number': n, 'module':'常识判断','questionStem':f'卷面样题{n}'} for n in range(1,4)]
        self.click('识别待处理的 1 页')
        self.wait('收录所选 0 题')
        self.click('提取匹配答案')
        self.click('提取个人作答')
        self.click('比对并只勾错题')
        self.wait('已勾选 1 道答案不一致的题，1 道无法比对')
        self.snap('compare')
        self.click('收录所选 1 题')
        self.wait('已收录 1 题')
        self.assertEqual(len(self.calls), 3)
        data = self.dump()
        m, = data['mistakes']
        self.assertEqual((m['questionNumber'],m['correctAnswer'],m['myAnswer'],m['errorType']),('1','B','C','unclassified'))
        self.assertEqual(sum(len(row['drafts']) for row in data['inbox']),2)

    def test_scan_denied(self):
        self.page.add_init_script("""
            navigator.mediaDevices.getUserMedia=async()=>{throw new Error('denied')}""")
        self.scanner()
        self.click('纸卷连扫')
        self.wait('无法打开相机')
        self.page.locator('input[accept="video/*"]').set_input_files(dict(
            name='invalid.webm', mimeType='video/webm', buffer=b'no video'))
        self.wait('无法播放这段录屏')
        self.page.keyboard.press('Escape')
        self.wait('拍摄试卷')
        self.assertEqual(self.calls, [])

    def recording(self, sequence):
        # Synthetic canvas artwork, encoded as an actual seekable WebM file.
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name)/'questions.webm'
        args=['ffmpeg','-loglevel','error','-f','image2pipe','-framerate','10','-i','pipe:0',
              '-an','-pix_fmt','yuv420p','-c:v','libvpx','-deadline','realtime','-cpu-used','8',str(path)]
        with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
            for number, frames in sequence:
                png = self.page.evaluate("""n=>{
                  const c=document.createElement('canvas')
                  c.width=640;c.height=480
                  const ctx=c.getContext('2d')
                  ctx.fillStyle='white';ctx.fillRect(0,0,640,480)
                  ctx.fillStyle='#1b3b6f';ctx.font='bold 36px Arial'
                  ctx.fillText('行测模拟练习',30,60)
                  ctx.font='40px Arial';ctx.fillText(String(n),500,60)
                  ctx.fillStyle='#181a1b';ctx.font='25px Arial'
                  ctx.fillText('下列哪项运算的结果等于 '+(n*47)+' ？',30,135)
                  for(let i=0;i<4;i++){
                    ctx.fillStyle='#eef1f4'
                    ctx.fillRect(30,175+64*i,565,50)
                    ctx.fillStyle='#181a1b'
                    ctx.fillText('ABCD'[i]+'.    '+(n*19+i)+' × '+(n+i),50,208+64*i)
                  }
                  return c.toDataURL().split(',')[1]
                }""",number)
                encoder.stdin.write(base64.b64decode(png)*frames)
        self.assertEqual(encoder.returncode,0)
        return path

    def select_region(self):
        self.click('框选题号')
        box=self.page.locator('video').bounding_box()
        scale=min(box['width']/640,box['height']/480)
        x=box['x']+(box['width']-640*scale)/2
        y=box['y']+(box['height']-480*scale)/2
        self.page.mouse.move(x+492*scale,y+20*scale)
        self.page.mouse.down()
        self.page.mouse.move(x+580*scale,y+70*scale,steps=5)
        self.page.mouse.up()
        self.snap('number')
        self.wait('读到 1')

    @unittest.skipUnless(shutil.which('ffmpeg'), 'ffmpeg required to encode a seekable test recording')
    def test_scan_recording(self):
        self.page.set_viewport_size({'width': 1024, 'height': 768})
        self.scanner(expected=4)
        clip=self.recording([(1,14),(2,13),(3,2),(4,14)])
        self.page.locator('input[accept="video/*"]').set_input_files(clip)
        self.wait('开始提取')
        self.select_region()
        self.click('开始提取')
        self.wait('核对整卷')
        self.snap('gaps')
        self.wait('疑似缺少 1 个题号')
        self.click('第 3 题')
        self.page.locator('input[type=range]').evaluate("""slider=>{
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'2.8')
          slider.dispatchEvent(new Event('input',{bubbles:true}))
        }""")
        self.page.wait_for_function("!document.querySelector('video').seeking && document.querySelector('video').currentTime > 2.7")
        self.click('补入此帧')
        self.wait('已存 4 张')
        self.click('核对')
        self.snap('review')
        self.assertFalse(self.page.get_by_text('疑似缺少').count())
        self.click('完成并查看本卷')
        self.wait('本卷已存 4 张')
        self.assertEqual(self.calls, [])
        self.wait('识别待处理的 4 页')
        self.click('只识别指定的题号')
        self.page.get_by_label('指定识别编号').fill('2,3')
        self.keys()
        self.page.once('dialog', lambda d:d.accept())
        self.click('识别指定图片')
        self.wait('已加入 2 页')
        self.page.get_by_text('待确认 · 1 题').nth(1).wait_for()
        self.assertEqual(len(self.calls),2)
        data=self.dump()
        self.assertEqual(len(data['originals']),4)
        by_time=sorted(data['inbox'],key=lambda r:r['scan']['seconds'])
        self.assertEqual([r['scan']['number'] for r in by_time],[1,2,3,4])
        self.assertEqual([len(r['drafts']) for r in by_time],[0,1,1,0])
        self.setUp()
        self.load(data)
        self.go('inbox')
        self.wait('识别待处理的 2 页')

    def archive_pdf(self):
        sheet = self.browser.new_page()
        sheet.set_content('<h2>1. First question</h2><div style="break-after:page">2. Another question</div>'
                          '<h2>3. Third question</h2><p>4. Fourth question</p>')
        pdf = sheet.pdf()
        sheet.context.close()
        self.go('inbox')
        self.page.locator('input[accept="application/pdf"]').set_input_files(
            dict(name='exam.pdf', mimeType='application/pdf', buffer=pdf))
        self.wait('已存入 2 页')
        self.snap('paper-inbox')
        self.click('整卷归档')
        self.page.get_by_label('试卷名称', exact=True).fill('整卷测试')
        self.page.get_by_label('总题数', exact=True).fill('4')
        self.page.get_by_label('答错数', exact=True).fill('1')
        self.page.get_by_label('未答数', exact=True).fill('0')
        self.page.get_by_label('答错题号', exact=True).fill('3')
        self.snap('paper-editor')
        self.click('保存到试卷库')
        self.wait('下载原始 PDF')
        self.wait('答对 3 / 4')
        self.snap('paper-reader')
        self.assertEqual(self.calls, [])
        return pdf

    def test_local_pdf_selection(self):
        self.archive_pdf()
        self.click('定位错题页')
        self.wait('已选第 2 页')
        self.page.get_by_label('本机提取科目').select_option('common_knowledge')
        self.click('本机提取 1 页')
        self.wait('本机提取 2 题')
        self.wait('收录所选 1 题')
        self.click('收录所选 1 题')
        self.wait('已收录 1 题')
        data=self.dump()
        self.assertEqual(self.calls,[])
        self.assertEqual(data['mistakes'][0]['questionNumber'],'3')
        self.assertEqual(data['inbox'][0]['drafts'][0]['number'],'4')
        self.assertEqual(len(data['papers'][0]['pages']),2)
        self.setUp()
        self.load(data)
        self.go('inbox?tab=papers')
        self.click('整卷测试')
        self.click('本机提取整卷 · 2 页')
        self.wait('跳过 1 页')
        data=self.dump()
        self.assertEqual(sorted(d['number'] for r in data['inbox'] for d in r['drafts']),['1','2','4'])
        self.assertEqual(self.calls,[])

    def test_local_pdf_page_links(self):
        sheet=self.browser.new_page()
        sheet.set_content('<div style="break-after:page">1. Which city? <br/>A. One B. Two</div>'
                          '<p>C. Three D. Four</p><p>2. Which is correct?<br/>A. One B. Two C. Three D. Four</p>')
        clip=sheet.pdf()
        sheet.context.close()
        self.go('inbox')
        self.page.locator('input[accept="application/pdf"]').set_input_files(
            dict(name='multi.pdf', mimeType='application/pdf',buffer=clip))
        self.wait('已存入 2 页')
        self.page.get_by_label('本机提取科目').select_option('common_knowledge')
        self.click('本机提取 2 页')
        self.wait('本机提取 2 题')
        self.click('试卷选题与答案匹配')
        self.page.get_by_placeholder('例如 3,7,12-16').fill('1')
        self.click('应用题号与答案')
        self.click('收录所选 1 题')
        self.wait('已收录 1 题')
        data=self.dump()
        record=data['mistakes'][0]
        self.assertEqual(len(record['extraOriginalIds']),1)
        self.assertIn('D. Four',record['questionStem'])
        self.go('inbox')
        self.page.get_by_text('待确认 · 1 题',exact=True).first.click()
        self.page.once('dialog',lambda d:d.accept())
        self.click('删除本页')
        self.wait('还没有待整理的题目')
        self.go('mistakes/'+record['id'])
        self.click('查看原图')
        self.page.get_by_alt_text('题目原图').nth(1).wait_for()
        self.assertEqual(len(self.dump()['originals']),2)
        self.assertEqual(self.calls,[])

    def test_local_answer_report(self):
        sheet=self.browser.new_page()
        sheet.set_content('<section style="break-after:page">1A 2D 3B</section>'
                          '<p>总题数 100</p><p>答错数 11</p><p>未答数 3</p>')
        data=sheet.pdf()
        sheet.context.close()
        self.go('inbox')
        self.page.locator('input[accept="application/pdf"]').set_input_files(
            dict(name='result.pdf',mimeType='application/pdf',buffer=data))
        self.wait('已存入 2 页')
        self.click('result.pdf · 第 1 页')
        self.click('本机读答案')
        self.wait('1A 2D 3B')
        self.click('整卷归档')
        self.click('从本卷选一张成绩单')
        self.page.get_by_label('成绩单所在页').select_option(index=2)
        self.click('本机读取成绩')
        self.wait('已在本机预填')
        self.click('保存到试卷库')
        self.wait('编辑成绩')
        self.wait('答对 86 / 100')
        self.assertEqual(self.calls,[])

    def test_archived_pdf(self):
        pdf=self.archive_pdf()
        with self.page.expect_download() as d:
            self.page.get_by_text('下载原始 PDF').click()
        self.assertEqual(d.value.path().read_bytes(),pdf)
        self.click('定位错题页')
        self.wait('已选第 2 页')
        self.keys()
        self.ocr=[dict(number=3,module='常识判断',questionStem='第三题'),dict(number=4,module='常识判断',questionStem='第四题')]
        self.page.once('dialog',lambda d:d.accept())
        self.click('识别所选 1 页')
        self.wait('待确认 · 2 题')
        self.click('收录所选 1 题')
        self.wait('已收录 1 题')
        self.assertEqual(len(self.calls),1)
        data=self.dump()
        self.assertEqual(len(data['originals']),3)
        self.assertEqual(len(data['papers'][0]['pages']),2)
        self.assertEqual(data['mistakes'][0]['questionNumber'],'3')
        self.assertEqual(data['inbox'][0]['drafts'][0]['number'],'4')
        self.setUp()
        self.load(data)
        self.go('inbox?tab=papers')
        self.wait('整卷正确率 75%')
        self.snap('paper-list')
        self.click('整卷测试')
        self.wait('下载原始 PDF')
        self.page.get_by_label('查看原卷第 2 页').click()
        self.page.get_by_alt_text('题目原图').wait_for()
        self.go('inbox')
        self.click('整卷测试 · 第 2 页')
        self.page.once('dialog',lambda d:d.accept())
        self.click('删除本页')
        self.wait('还没有待整理的题目')
        self.go('mistakes/'+data['mistakes'][0]['id'])
        self.page.once('dialog',lambda d:d.accept())
        self.click('删除')
        self.page.wait_for_url('**/weakDetect/mistakes')
        data=self.dump()
        self.assertEqual(len(data['mistakes']),0)
        self.assertEqual(len(data['originals']),3)
        self.go('inbox?tab=papers')
        self.click('整卷测试')
        self.page.once('dialog',lambda d:d.accept())
        self.click('删除试卷')
        self.wait('把整卷留在本机')
        self.assertEqual(self.dump()['originals'],[])

    def test_whole_paper_on_demand(self):
        self.page.set_viewport_size({'width': 1024, 'height': 768})
        self.page.set_default_timeout(20000)
        sheet = self.browser.new_page()
        sheet.set_content(''.join('<section style="break-after:page">' +
                          ''.join(f'<h3>{i}. Which choice is correct?</h3><p>A. Red B. Blue C. Orange D. Green</p>'
                                  for i in range(n,n+5)) + '</section>' for n in range(1,131,5)))
        pdf=sheet.pdf()
        sheet.context.close()
        self.go('inbox')
        start=time.perf_counter()
        self.page.locator('input[accept="application/pdf"]').set_input_files(
            dict(name='行测综合模拟卷.pdf',mimeType='application/pdf',buffer=pdf))
        self.wait('已存入 26 页')
        self.click('整卷归档')
        self.page.get_by_label('总题数',exact=True).fill('130')
        self.page.get_by_label('未答数',exact=True).fill('0')
        self.page.get_by_label('答错题号',exact=True).fill('1,4,27,129')
        self.click('保存到试卷库')
        self.wait('下载原始 PDF')
        self.wait('答对 126 / 130')
        self.click('定位错题页')
        self.wait('已选第 1、6、26 页')
        print('26 pages, 130 items, 4 wrong on 3 pages; %.1fs automated import to locate'%(time.perf_counter()-start))
        self.snap('whole')
        self.assertEqual(self.calls,[])
        self.page.get_by_text('分析',exact=True).last.click()
        self.wait('整卷正确率 96.9%')
        self.page.get_by_text('整卷正确率 96.9%').first.click()
        self.click('行测综合模拟卷')
        self.click('定位错题页')
        self.keys()
        self.page.once('dialog',lambda d:d.accept())
        self.click('识别所选 3 页')
        self.page.get_by_text('待确认 · 1 题').nth(2).wait_for()
        self.assertEqual(len(self.calls),3)
        data=self.dump()
        self.assertEqual(len(data['originals']),27)
        self.assertEqual(len(data['inbox']),3)
        self.assertEqual(len(data['papers'][0]['pages']),26)
        self.assertEqual(len(data['mistakes']),0)

    def test_archived_report(self):
        self.go('inbox')
        self.page.locator('input[multiple]').set_input_files([ROOT/'public/icon-192.png',ROOT/'public/icon-512.png'])
        self.wait('已存入 2 页')
        self.keys()
        self.click('整卷归档')
        self.click('从本卷选一张成绩单')
        self.page.get_by_label('成绩单所在页').select_option(index=2)
        self.ocr=dict(total=130,wrong=30,blank=4,wrongNumbers=[3,9],blankNumbers=[128])
        self.page.once('dialog',lambda d:d.accept())
        self.click('只识别成绩单')
        self.wait('已预填')
        self.assertEqual(self.page.get_by_label('总题数',exact=True).input_value(),'130')
        self.page.get_by_label('未答题号',exact=True).fill('9')
        self.click('保存到试卷库')
        self.wait('同一题不能同时标为答错和未答')
        self.page.get_by_label('未答题号',exact=True).fill('128')
        self.click('保存到试卷库')
        self.wait('答对 96 / 130')
        self.click('定位错题页')
        self.wait('未定位 3、9')
        self.assertFalse(self.page.get_by_label('选择第 2 页').count())
        self.page.get_by_label('本页题号').fill('1-10')
        self.click('保存标注')
        self.wait('页码标注已保存')
        self.click('定位错题页')
        self.wait('已选第 1 页')
        self.click('手动整理')
        self.wait('放入收件箱 1 页')
        data=self.dump()
        self.assertEqual(len(data['inbox']),1)
        self.assertEqual(data['papers'][0]['pages'][1]['role'],'report')
        self.assertEqual(len(self.calls),1)

    def test_attach_to_paper(self):
        self.scanner()
        self.page.keyboard.press('Escape')
        self.page.locator('input[multiple]').set_input_files(ROOT/'public/icon-192.png')
        self.wait('已存入 1 页')
        self.click('整卷归档')
        self.click('保存到试卷库')
        self.wait('编辑成绩')
        self.wait('成绩待补')
        self.go('inbox')
        self.page.locator('input[multiple]').set_input_files(ROOT/'public/icon-512.png')
        self.wait('已存入 1 页')
        self.click('整卷归档')
        self.snap('attach')
        self.page.get_by_label('归档位置').select_option(index=1)
        self.click('保存修改')
        self.wait('原图 2 张')
        self.click('编辑成绩')
        self.page.get_by_label('总题数',exact=True).fill('10')
        self.page.get_by_label('答错题号',exact=True).fill('2,7')
        self.click('保存修改')
        self.click('按每页首题号批量标注')
        self.page.get_by_label('每页首题号').fill('1,6')
        self.page.once('dialog',lambda d:d.accept())
        self.click('批量标注')
        self.wait('已按首题号标注')
        self.click('定位错题页')
        self.wait('已选第 1、2 页')
        data=self.dump()
        self.assertEqual(len(data['papers']),1)
        self.assertEqual(len(data['inbox']),0)
        self.assertEqual(len(data['originals']),2)
        self.assertEqual(self.calls,[])

    def test_image_archive(self):
        self.go('inbox')
        self.snap('empty')
        self.page.locator('input[multiple]').set_input_files([ROOT / 'public/icon-192.png'] * 2)
        self.wait('跳过 1 张重复图片')
        self.assertEqual(len(self.calls), 0)
        self.go('inbox')
        self.wait('识别待处理的 1 页')
        self.keys()
        self.ocr = [dict(module='常识判断', correctAnswer='', number=str(i),
                         knowledgePoint='地理', questionStem=f'模拟试题{i} A. 是 B. 否') for i in [3, 7]]
        self.click('识别待处理的 1 页')
        self.wait('待确认 · 2 题')
        self.snap('ready')
        self.click('试卷选题与答案匹配')
        self.page.get_by_placeholder('例如 3,7,12-16').fill('7')
        self.page.get_by_placeholder('例如 3B 7A 12对').fill('7B')
        self.click('应用题号与答案')
        self.wait('收录所选 1 题')
        self.click('收录所选 1 题')
        self.wait('已收录 1 题')
        self.assertEqual(len(self.calls), 1)
        data = self.dump()
        self.assertEqual(data['version'], 4)
        self.assertEqual(len(data['originals']), 1)
        self.assertEqual(len(data['inbox'][0]['drafts']), 1)
        m, = data['mistakes']
        self.assertEqual((m['questionNumber'], m['correctAnswer']), ('7', 'B'))
        self.assertEqual(m['originalId'], data['originals'][0]['id'])
        self.assertNotIn('jobs', data)
        self.assertNotIn('dashscope_key', data)
        self.setUp()  # 新的隔离上下文，确认完整恢复
        self.load(data)
        self.go('mistakes/'+m['id'])
        self.click('查看原图')
        self.page.get_by_alt_text('题目原图').wait_for()
        self.go('inbox')
        self.wait('待确认 · 1 题')

    def test_pdf_and_pause(self):
        sheet = self.browser.new_page()
        sheet.set_content('<div style="break-after: page">A</div><div>Page B</div>')
        pdf = sheet.pdf()
        sheet.context.close()
        self.go('inbox')
        self.page.get_by_placeholder('默认全部，可填 1,3,5-8').fill('2')
        self.page.locator('input[accept="application/pdf"]').set_input_files(
            dict(name='paper.pdf', mimeType='application/pdf', buffer=pdf))
        self.wait('paper.pdf · 第 2 页')
        self.keys()
        self.page.get_by_text('任务中心').first.click()
        self.click('暂停队列')
        self.wait('继续队列')
        self.click('收件箱 1')
        self.click('识别待处理的 1 页')
        self.wait('排队中')
        self.go('inbox?tab=tasks')
        self.wait('继续队列')
        self.snap('tasks')
        self.assertEqual(self.calls, [])
        self.click('继续队列')
        self.wait('已完成 1')
        self.go('inbox')
        self.wait('待确认 · 1 题')
        self.assertEqual(len(self.calls), 1)

    def test_large_fast_report(self):
        data = sample(1000)
        for m in data['mistakes']:
            m['questionStem'] += '模拟材料' * 560
        self.page.set_default_timeout(12000)
        self.load(data)
        self.keys()
        self.go('batch')
        self.wait('统计全部 1000 题')
        self.snap('report')
        self.page.get_by_role('button', name='分析', exact=True).click()
        self.wait('模拟报告')
        self.assertEqual(len(self.calls), 1)
        self.assertLess(len(self.calls[0]['messages'][0]['content']), 20000)
        self.go('batch')
        self.wait('已是最新')
        self.assertEqual(len(self.calls), 1)

    def test_incremental_analysis(self):
        self.load(sample(18))
        self.keys()
        self.go('batch')
        self.click('逐题归因 + 复盘')
        self.wait('新增 18 题分 3 批')
        self.page.get_by_role('button', name='分析', exact=True).click()
        self.wait('模拟报告')
        self.assertEqual(len(self.calls), 4)
        data = self.dump()
        self.assertEqual(sum('insight' in m for m in data['mistakes']), 18)
        self.load(dict(mistakes=sample(19)['mistakes'][-1:]))
        self.go('batch')
        self.click('逐题归因 + 复盘')
        self.wait('复用 18 题，新增 1 题')
        self.click('重析')
        self.wait('已是最新')
        self.assertEqual(len(self.calls), 6)

    def test_share_target(self):
        page = self.browser.new_page()
        self.addCleanup(page.context.close)
        page.set_default_timeout(7000)
        page.goto(BASE, wait_until='networkidle')
        page.wait_for_function("navigator.serviceWorker.controller !== null")
        page.context.set_offline(True)
        page.evaluate("""() => {
            const form = document.createElement('form')
            form.method = 'POST'
            form.enctype = 'multipart/form-data'
            form.action = '/weakDetect/receive'
            const input = document.createElement('input')
            input.type = 'file'
            input.name = 'images'
            form.append(input)
            document.body.append(form)
        }""")
        page.locator('input[name=images]').set_input_files(ROOT/'public/icon-192.png')
        page.evaluate("document.querySelector('form').submit()")
        page.wait_for_url('**/weakDetect/inbox**')
        page.get_by_text('已存入 1 页').wait_for()
        self.assertEqual(page.evaluate("caches.open('weakdetect-share-v1').then(async s => (await s.keys()).length)"), 0)

    def test_answer_sheet(self):
        self.go('inbox')
        self.keys()
        self.page.locator('input[multiple]').set_input_files([ROOT/'public/icon-192.png', ROOT/'public/icon-512.png'])
        self.wait('已存入 2 页')
        self.ocr = [{'number': 26, 'answer': 'C'}, {'number': 27, 'answer': 'B'}]
        self.click('icon-512.png')
        self.click('识别为答案页')
        self.wait('答案页 · 已识别')
        self.ocr = [{'module': '常识判断', 'questionStem': '样本', 'number': 26}]
        self.click('识别待处理的 1 页')
        self.wait('待确认 · 1 题')
        self.click('提取匹配答案')
        self.assertEqual(self.page.get_by_placeholder('例如 3B 7A 12对').input_value(), '26C')
        self.click('应用题号与答案')
        self.wait('已按题号更新')
        self.click('收录所选 1 题')
        self.wait('已收录 1 题')
        self.assertEqual(self.dump()['mistakes'][0]['correctAnswer'], 'C')

    def test_failure_resumes_current_batch(self):
        self.load(sample(18))
        self.keys()
        self.fail_call = 2
        self.go('batch')
        self.click('逐题归因 + 复盘')
        self.page.get_by_role('button', name='分析', exact=True).click()
        self.wait('本批归因题数不符')
        data = self.dump()
        self.assertEqual(sum('insight' in m for m in data['mistakes']), 8)
        self.go('inbox?tab=tasks')
        self.click('失败 1')
        self.click('重试')
        self.wait('已完成 1')
        self.assertEqual(len(self.calls), 5)
        self.assertEqual(self.calls[1], self.calls[2])
        self.assertNotEqual(self.calls[0], self.calls[2])
        self.assertEqual(len(self.dump()['moduleAnalyses']), 1)

    def test_budget_survives_reload(self):
        self.load(sample(11))
        self.keys()
        self.go('inbox?tab=tasks')
        self.page.locator('select').select_option('10')
        self.page.on('dialog', lambda dialog: dialog.accept())
        self.go('mistakes')
        self.click('后台一键诊断')
        self.wait('10/11')
        self.go('inbox?tab=tasks')
        self.wait('今日已达限额')
        self.assertEqual(len(self.calls), 10)
        self.page.locator('select').select_option('20')
        self.wait('已完成 11')
        self.assertEqual(len(self.calls), 11)

    def test_original_v6_upgrade(self):
        self.page.goto(BASE + 'favicon.svg')
        self.page.evaluate('''row => new Promise((resolve, reject) => {
            const request = indexedDB.open('ExamMistakeDB', 60)
            request.onupgradeneeded = () => {
                const table = request.result.createObjectStore('mistakes', {keyPath:'id'})
                for (const key of ['module','errorType','knowledgePoint','createdAt','updatedAt',
                        'mastered','entryType','questionType']) table.createIndex(key, key)
                table.add({...row, createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt)})
                for (const name of ['reviewPlans','analysisReports','moduleAnalyses',
                        'practiceSessions','practiceRecords']) {
                    const store = request.result.createObjectStore(name, {keyPath:'id'})
                    if (name !== 'reviewPlans') store.createIndex('createdAt','createdAt')
                    else for (const key of ['date','completed']) store.createIndex(key,key)
                    if (['moduleAnalyses', 'practiceSessions'].includes(name)) store.createIndex('module','module')
                }
            }
            request.onsuccess = () => { request.result.close(); resolve(true) }
            request.onerror = () => reject(request.error)
        })''', sample(1)['mistakes'][0])
        self.go('inbox')
        self.wait('批量截图')
        self.assertEqual(self.dump()['mistakes'], sample(1)['mistakes'])

    def test_offline(self):
        p = self.browser.new_page()
        self.addCleanup(p.context.close)
        p.set_default_timeout(6000)
        p.goto(BASE, wait_until='networkidle')
        p.wait_for_function("navigator.serviceWorker.controller !== null")
        p.context.set_offline(True)
        p.goto(BASE+'log')
        p.get_by_text('数量关系', exact=True).click()
        p.locator('textarea').first.fill('离线样题')
        p.get_by_text('A', exact=True).first.click()
        p.get_by_text('收录错题', exact=True).click()
        p.get_by_text('共收录 1 题').wait_for()
        p.goto(BASE+'review')
        p.get_by_text('开始作答').click()
        p.get_by_text('选择 A').click()
        p.get_by_text('确认作答').click()
        p.get_by_text('完成交卷').click()
        p.get_by_text('逐题回顾').click()
        p.get_by_text('离线样题').first.wait_for()


if __name__ == '__main__':
    unittest.main(verbosity=2)
