"""Structured answer entry, fake media devices and mock ASR. No internet or real recordings."""
import json
import os
from pathlib import Path
import unittest
import qwen_bank as bank

PAPER="""判断题
1. 昼夜交替与地球自转有关。（ ）
单选题
1. 哪个词含有颜色？
A. 柳绿 B. 山峰 C. 山石 D. 木桌
多选题
1. 以下哪些属于水果？
A. 苹果 B. 梨 C. 米 D. 小麦"""

class EntryTests(unittest.TestCase):
    setUpClass=classmethod(bank.QwenTests.setUpClass.__func__)
    setUp=bank.QwenTests.setUp
    tearDown=bank.QwenTests.tearDown
    keys=bank.QwenTests.keys
    download=bank.QwenTests.download
    click=bank.QwenTests.click

    def route(self,route):
        r=route.request
        if r.url==bank.VL and r.method=='POST' and r.post_data_json['model']=='qwen3-asr-flash':
            body=r.post_data_json
            self.calls.append(body)
            audio=body['input']['messages'][0]['content'][0]['audio']
            self.assertTrue(audio.startswith('data:audio/wav;base64,UklG'))
            return route.fulfill(headers={'Access-Control-Allow-Origin':'*'},json={'output':{'choices':[
                {'message':{'content':[{'text':'单选一，多选题一。'}]}}]}})
        return bank.QwenTests.route(self,route)

    def snap(self,label):
        if os.getenv('INTAKE_SHOTS'):
            self.p.screenshot(path=str(Path(os.getenv('INTAKE_SHOTS'))/('wd16-'+label+'.png')))
        self.assertTrue(self.p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'))

    def book(self):
        p=self.p
        self.click('粘贴文字')
        p.get_by_label('粘贴卷名').fill('公基模拟卷')
        p.get_by_label('粘贴题目').fill(PAPER)
        self.click('拆分并校对')
        p.get_by_label('全卷科目').select_option('common_knowledge')
        self.click('确认入库 · 3 题')
        self.click('按题号批量加入错题本')

    def confirm(self):
        self.p.once('dialog',lambda d:d.accept())
        self.click('核对并加入')

    def test_attempts(self):
        p=self.p
        self.book()
        wrong=p.get_by_label('错题号',exact=True)
        wrong.fill('1')
        p.get_by_text('本卷分段编号',exact=False).wait_for()
        wrong.fill('判断题错了一')
        p.get_by_label('存疑题号',exact=True).fill('单选一、多选一')
        self.click('补标准答案 / 我的作答')
        p.get_by_label('标准答案（可单独补）').fill('判断1对 单选1A 多选1AB')
        p.get_by_label('我的作答（有标准答案时自动比对）').fill('判断1错 单选1A 多选1CA')
        self.click('核对 3 题 · 错 2 · 存疑 2')
        p.get_by_text('漏选 B · 多选 C',exact=False).first.wait_for()
        self.snap('preview')
        self.confirm()
        p.get_by_text('已记录 3 次作答',exact=False).wait_for()
        self.click('作答与复盘 · 3 条')
        p.locator('.bk-history .bk-entry > summary').filter(has_text='多选1').click()
        p.get_by_role('textbox',name='本次复盘').fill('我混淆了两个选项')
        self.click('保存复盘')
        p.locator('.bk-history summary').get_by_text('我混淆了两个选项',exact=True).first.wait_for()
        self.snap('history')
        wrong.fill('单选1')
        self.confirm()
        p.get_by_text('1 道存疑转错题',exact=False).wait_for()
        data=self.download()
        self.assertEqual(len(data['bankAttempts']),4)
        self.assertEqual(len(data['mistakes']),3)
        self.assertEqual(sum(a['doubtful'] for a in data['bankAttempts']),2)
        self.assertEqual([a['note'] for a in data['bankAttempts'] if a['note']],['我混淆了两个选项'])
        self.assertEqual([q['key'] for q in data['bankBooks'][0]['refs']],['对','A','AB'])
        self.assertTrue(all(not q['answer'] for q in data['bankQuestions']))
        self.assertTrue(all(q['questionType']=='mistake' for q in data['mistakes']))
        self.assertEqual(self.calls,[])

    def test_partial_book(self):
        p=self.p
        self.click('粘贴文字')
        p.get_by_label('粘贴卷名').fill('复盘选题')
        p.get_by_label('粘贴题目').fill(PAPER)
        self.click('拆分并校对')
        p.get_by_label('全卷科目').select_option('common_knowledge')
        self.click('只收错题和存疑题 · 语音或输入')
        p.get_by_label('只收错题号').fill('多选一')
        p.get_by_label('只收存疑题号').fill('单选一、多选一')
        p.once('dialog',lambda d:d.accept())
        self.click('按号选题')
        p.get_by_text('入库 2 题并登记 2 题',exact=True).wait_for()
        p.get_by_text('文字草稿已保存',exact=True).wait_for()
        p.reload()
        p.once('dialog',lambda d:d.accept())
        self.click('入库 2 题并登记 2 题')
        p.get_by_text('作答与复盘 · 2 条',exact=True).wait_for()
        data=self.download()
        self.assertEqual(len(data['bankQuestions']),2)
        self.assertEqual(len(data['bankAttempts']),2)
        self.assertEqual(len(data['mistakes']),2)
        self.assertEqual(data['bankDrafts'],[])
        self.assertEqual([r['number'] for r in data['bankBooks'][0]['refs']],['2','3'])
        self.assertEqual(self.calls,[])

    def test_later_keys_and_missing_marks(self):
        self.book()
        p=self.p
        p.get_by_label('错题号',exact=True).fill('单选1')
        self.confirm()
        p.get_by_text('已记录 1 次作答',exact=False).wait_for()
        self.click('补标准答案 / 我的作答')
        key=p.get_by_label('标准答案（可单独补）')
        key.fill('单选1B')
        p.once('dialog',lambda d:d.accept())
        self.click('核对并补答案')
        p.get_by_text('已补 1 道标准答案',exact=False).wait_for()
        self.click('补标准答案 / 我的作答')
        key.fill('单选1C')
        p.get_by_text('与已有标准答案冲突',exact=False).wait_for()
        data=self.download()
        self.assertEqual(len(data['bankAttempts']),1)
        self.assertEqual(data['mistakes'][0]['correctAnswer'],'B')
        self.assertEqual(data['bankBooks'][0]['refs'][1]['key'],'B')
        self.assertEqual(self.calls,[])

    def test_number_panel(self):
        self.book()
        p=self.p
        self.click('点选题号')
        grid=p.locator('.bk-grid')
        grid.get_by_role('button',name='单选1',exact=True).click()
        grid.get_by_role('button',name='多选1',exact=True).click()
        grid.get_by_role('button',name='单选1',exact=True).click()
        self.click('标存疑 · 0')
        grid.get_by_role('button',name='多选1',exact=True).click()
        grid.get_by_role('button',name='判断1',exact=True).click()
        p.get_by_text('核对 2 题 · 错 1 · 存疑 2').wait_for()
        self.snap('panel')
        self.confirm()
        p.get_by_text('已记录 2 次作答',exact=False).wait_for()
        backup=self.download()
        self.assertEqual({(a['number'],a['outcome'],a['doubtful']) for a in backup['bankAttempts']},
                         {('1','unknown',True),('3','wrong',True)})
        self.assertEqual(self.calls,[])

    def test_device_fallback(self):
        p=self.p
        self.book()
        self.click('语音报号')
        p.get_by_text('未设置千问密钥。',exact=False).wait_for()
        self.click('取消')
        self.assertEqual(self.calls,[])

    @unittest.skipUnless(os.getenv('ENGINE','chromium')=='chromium','Chromium MediaRecorder mock')
    def test_mic(self):
        self.keys()
        self.book()
        p=self.p
        p.evaluate("""() => {
          navigator.mediaDevices.getUserMedia = async o => {
            if (!o.audio || o.video) throw new Error('wrong media');
            const c = new AudioContext(), d = c.createMediaStreamDestination()
            window.audioContext = c
            const input = c.createConstantSource()
            input.offset.value=0
            input.connect(d)
            input.start()
            window.fakeStream = d.stream
            return d.stream
          }
        }""")
        self.click('语音报号')
        self.click('开始录音')
        p.get_by_text('结束录音 · 1 秒',exact=True).wait_for()
        p.get_by_text('结束录音 · ',exact=False).first.click()
        p.get_by_text('发送给千问转写').wait_for()
        self.assertTrue(p.evaluate("fakeStream.getTracks().every(t=>t.readyState==='ended')"))
        self.assertEqual(self.calls,[])
        self.click('发送给千问转写')
        p.get_by_text('核对 2 题 · 错 2 · 存疑 0').wait_for()
        self.snap('voice')
        self.confirm()
        p.get_by_text('已记录 2 次作答',exact=False).wait_for()
        data=self.download()
        self.assertEqual(len(self.calls),1)
        self.assertNotIn('data:audio/',json.dumps(data))
        self.assertEqual(sorted(a['number'] for a in data['bankAttempts']),['2','3'])

    @unittest.skipUnless(os.getenv('ENGINE','chromium')=='chromium','Chromium MediaStream mock')
    def test_scan(self):
        self.keys()
        p=self.p
        p.evaluate("""() => {
          const c=document.createElement('canvas')
          c.width=600;c.height=800
          const ctx=c.getContext('2d')
          window.paint=n=>{
            ctx.fillStyle='#fff';ctx.fillRect(0,0,600,800)
            ctx.fillStyle='#222'
            for(let i=0;i<20;i++)ctx.fillRect(60,55+i*32+n*13,320+((i+n)*15)%160,6)
          }
          paint(0)
          navigator.mediaDevices.getUserMedia=async o=>{
            if(o.audio) throw new Error('audio requested')
            window.fakeStream=c.captureStream(10)
            setInterval(()=>ctx.drawImage(c,0,0),80)
            return window.fakeStream
          }
        }""")
        p.get_by_text('纸卷连拍',exact=False).first.click()
        p.get_by_text('识别 1 页',exact=True).wait_for()
        p.wait_for_timeout(1100)
        self.assertEqual(p.locator('.bk-strip button').count(),1)
        p.evaluate('paint(1)')
        p.get_by_text('识别 2 页',exact=True).wait_for()
        self.snap('scanner')
        self.click('识别 2 页')
        p.get_by_text('发送并识别 2 页',exact=True).wait_for()
        self.assertTrue(p.evaluate("fakeStream.getTracks().every(t=>t.readyState==='ended')"))
        self.assertEqual(self.calls,[])
        self.responses=[[dict(bank.QUESTION,original='A',correction='D',unsure=True)],[dict(bank.QUESTION,number='2')]]
        self.click('发送并识别 2 页')
        self.click('确认入库 · 2 题')
        self.click('按题号批量加入错题本')
        self.click('补标准答案 / 我的作答 · 有手写标记')
        self.click('核对 1 道手写标记')
        self.click('填入原选和存疑')
        self.confirm()
        p.get_by_text('已记录 1 次作答',exact=False).wait_for()
        data=self.download()
        self.assertNotIn('data:image/',json.dumps(data))
        a=data['bankAttempts'][0]
        self.assertEqual((a['mine'],a['answer'],a['outcome'],a['doubtful']),('A','','unknown',True))

if __name__=='__main__':
    unittest.main(verbosity=2)
