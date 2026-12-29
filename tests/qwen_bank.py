"""Test the Qwen flow with an isolated origin, mock credentials and no external traffic."""
import json
import os
from pathlib import Path
import threading
import unittest

from playwright.sync_api import sync_playwright
from mobile_offline import LocalServer, Preview

ROOT = Path(__file__).resolve().parents[1]
VL = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
QUESTION = dict(number='1',kind='选择',module='政治理论',questionStem='请选择正确的一项。①甲 ②乙',
                options=dict(A='一',B='二',C='三',D='四'),printedAnswer='',issue='',incomplete=False)


class QwenTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = getattr(pw,os.getenv('ENGINE','chromium')).launch()
        cls.addClassCleanup(cls.browser.close)
        server = LocalServer(('127.0.0.1',0),Preview)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        cls.base = f'http://127.0.0.1:{server.server_port}/weakDetect/'

    def setUp(self):
        p=self.p=self.browser.new_page(viewport={'width':390,'height':844},has_touch=True,
                                      is_mobile=True,service_workers='block')
        self.addCleanup(p.context.close)
        p.set_default_timeout(12000)
        self.calls=[]
        self.bad=[]
        self.responses=[]
        p.context.route('**/*',self.route)
        p.on('pageerror',lambda error:self.bad.append(str(error)[:120]))
        p.goto(self.base+'bank')
        self.assertEqual(p.get_by_text('千问识别',exact=True).get_attribute('aria-pressed'),'true')

    def tearDown(self):
        self.assertEqual(self.bad,[])

    def route(self,route):
        r=route.request
        if (r.url.startswith(self.base) or r.url.startswith('blob:'+self.base.split('/weakDetect/')[0]+'/')) and r.method=='GET':
            return route.continue_()
        headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, content-type',
                 'Access-Control-Allow-Methods':'POST,OPTIONS'}
        if r.url==VL and r.method=='OPTIONS':
            return route.fulfill(status=204,headers=headers)
        if r.url!=VL or r.method!='POST':
            self.bad.append(r.url[:80])
            return route.abort()
        body=r.post_data_json
        self.calls.append(body)
        if r.headers.get('authorization')!='Bearer test-only' or body['model']!='qwen-vl-max':
            self.bad.append('missing credentials or unexpected model')
        result=self.responses.pop(0) if self.responses else [QUESTION]
        if isinstance(result,int):
            return route.fulfill(status=result,headers=headers)
        return route.fulfill(headers=headers,json={'output':{'choices':[{
            'message':{'content':[{'text':json.dumps(result,ensure_ascii=False)}]}}]}})

    def keys(self):
        self.p.evaluate("localStorage.setItem('dashscope_key','test-only')")
        self.p.reload()
        self.p.get_by_text('千问识别',exact=True).wait_for()

    def click(self,name):
        self.p.get_by_text(name,exact=True).first.click()

    def images(self,n=1):
        paths=[ROOT/'public/icon-192.png',ROOT/'public/icon-512.png']
        self.p.get_by_label('选择相册图片').set_input_files(paths[:n])

    def download(self):
        self.p.goto(self.base+'settings')
        with self.p.expect_download() as dl:
            self.click('下载备份到本地（JSON）')
        data=json.loads(dl.value.path().read_text())
        self.assertNotIn('test-only',json.dumps(data))
        self.assertEqual(data['originals'],[])
        self.assertEqual(data['inbox'],[])
        return data

    def test_config_link_and_local_preference(self):
        self.click('相册')
        self.p.get_by_label('通义千问 API Key',exact=True).wait_for()
        self.p.goto(self.base+'bank')
        self.click('本机识别')
        self.keys()
        self.assertEqual(self.p.get_by_text('本机识别',exact=True).get_attribute('aria-pressed'),'true')
        self.assertEqual(self.calls,[])

    def test_missing_key_and_cancel(self):
        self.images()
        self.p.get_by_text('图片未发送').wait_for()
        self.keys()
        self.images()
        self.click('取消')
        self.p.get_by_text('已停止。').first.wait_for()
        self.assertEqual(self.calls,[])
        self.assertEqual(self.download()['bankDrafts'],[])

    def test_one_page_many_questions(self):
        self.keys()
        self.responses=[[QUESTION,dict(QUESTION,number=2,printedAnswer='标准答案：B'),
            dict(QUESTION,number=3,options={},incomplete=True,issue='待补下一页')]]
        self.images()
        self.p.get_by_text('发送并识别 1 页').wait_for()
        self.assertEqual(len(self.calls),0)
        self.click('发送并识别 1 页')
        self.p.get_by_text('核对剩余 1 项',exact=True).wait_for()
        self.assertEqual(len(self.calls),1)
        content=self.calls[0]['input']['messages'][0]['content']
        self.assertTrue(content[0]['image'].startswith('data:image/jpeg;base64,'))
        self.assertIn('不解题',content[1]['text'])
        self.assertNotIn('icon-192',str(content))
        d=self.download()['bankDrafts'][0]
        self.assertTrue(d['viaQwen'])
        self.assertEqual([r['answer'] for r in d['rows']],['','B',''])
        self.assertEqual(len(d['rows']),3)
        self.assertTrue(d['rows'][2]['warnings'])

    def test_retry_only_failed_page(self):
        self.keys()
        self.responses=[[QUESTION],429,[dict(QUESTION,number=2)]]
        self.images(2)
        self.click('发送并识别 2 页')
        self.p.get_by_text('千问请求受限').wait_for()
        self.click('重试本页')
        self.p.get_by_text('确认入库 · 2 题').wait_for()
        self.assertEqual(len(self.calls),3)
        self.assertNotEqual(self.calls[0],self.calls[1])
        self.assertEqual(self.calls[1],self.calls[2])
        self.assertEqual(len(self.download()['bankDrafts'][0]['rows']),2)

    def test_partial_stop(self):
        self.keys()
        self.responses=[[QUESTION],403]
        self.images(2)
        self.click('发送并识别 2 页')
        self.p.get_by_role('dialog').get_by_text('停止处理',exact=True).click()
        self.p.get_by_text('已停止。已保存 1 份文字草稿。').wait_for()
        rows=self.download()['bankDrafts'][0]['rows']
        self.assertEqual(rows[0]['number'],'1')
        self.assertEqual(rows[1]['raw'],'')
        self.assertEqual(len(self.calls),2)

    @unittest.skipUnless(os.getenv('ENGINE','chromium')=='chromium','Chromium provides print-to-PDF')
    def test_pdf_text_stays_local(self):
        sheet=self.browser.new_page()
        self.addCleanup(sheet.context.close)
        for scan in [False,True]:
            sheet.set_content('<p>1. Test question?</p><p>A. Red B. Blue C. Grey D. Black</p>'+
                              ('<div style="break-before: page; width:80px;height:80px;background:red"></div>' if scan else ''))
            pdf=sheet.pdf(print_background=True)
            if scan:
                self.keys()
                self.responses=[[dict(QUESTION,number=2)]]
            self.p.get_by_label('选择多份 PDF').set_input_files(dict(name='exam.pdf',mimeType='application/pdf',buffer=pdf))
            if scan:
                self.p.get_by_text('第 2 页。整页图').wait_for()
                self.click('发送并识别 1 页')
            self.p.locator('.bk-save').wait_for()
            self.assertEqual(len(self.calls),int(scan))
            self.click('返回题库')
        self.assertEqual(len(self.download()['bankDrafts']),2)

if __name__=='__main__':
    unittest.main(verbosity=2)
