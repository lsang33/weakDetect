"""Offline end-to-end acceptance for the local text bank. Uses only synthetic questions."""
import json
import unittest
import mobile_offline as offline

SAMPLE = """1. 本次练习要检索哪一种颜色？
A. 松绿色
B. 浅灰
C. 深蓝
D. 白色
正确答案：A
【解析】对应第一项。"""


class BankTests(offline.LocalTests):
    def scenario(self,name,width):
        p=self.start(name,width)
        p.goto(self.base+'bank')
        def click(s):
            p.get_by_text(s,exact=True).first.click()
        def import_text(title):
            click('粘贴文字')
            p.get_by_label('粘贴卷名').fill(title)
            p.get_by_label('粘贴题目').fill(SAMPLE)
            click('拆分并校对')
            p.get_by_text('确认入库 · 1 题',exact=True).wait_for()
            self.snap('bank-review')
            click('确认入库 · 1 题')
            p.get_by_text('已入库 1 题').first.wait_for()
        def download():
            p.goto(self.base+'settings')
            with p.expect_download() as dl:
                click('下载备份到本地（JSON）')
            return json.loads(dl.value.path().read_text())
        p.get_by_text('把试题存成文字').wait_for()
        self.snap('bank')
        import_text('演示卷一')
        click('返回题库')
        import_text('演示卷二')
        p.get_by_text('复用 1 题').first.wait_for()
        click('返回题库')
        click('搜索题干、选项和知识点')
        p.get_by_label('搜索题目').fill('松绿色')
        click('搜索')
        p.locator('.bk-entry > summary').first.click()
        click('查看答案与解析')
        p.get_by_text('对应第一项。').first.wait_for()
        click('加入错题本')
        p.get_by_label('错题科目').select_option('common_knowledge')
        click('确认加入错题本')
        p.get_by_text('查看已收录的错题').first.wait_for()
        self.snap('bank-detail')
        p.goto(self.base+'bank')
        p.get_by_text('本机识别',exact=True).click()
        p.get_by_label('选择相册图片').set_input_files(self.image())
        p.get_by_text('核对剩余').first.wait_for(timeout=40000)
        p.reload()
        p.get_by_text('核对剩余').first.wait_for()
        backup=download()
        self.assertEqual(backup['version'],6)
        self.assertEqual(len(backup['bankAttempts']),1)
        self.assertEqual(len(backup['bankBooks']),2)
        self.assertEqual(len(backup['bankQuestions']),1)
        self.assertEqual(len(backup['bankDrafts']),1)
        self.assertEqual(backup['originals'],[])
        self.assertEqual(backup['inbox'],[])
        self.assertNotIn('data:image/',json.dumps(backup))
        q=backup['bankQuestions'][0]
        self.assertEqual(q['options'],['松绿色','浅灰','深蓝','白色'])
        self.assertEqual(q['answer'],'A')
        self.assertNotIn('terms',q)
        self.assertEqual(backup['mistakes'][0]['bankId'],q['id'])
        self.assertEqual(self.bad,[])
        p=self.start(name,width)
        p.goto(self.base+'settings')
        with p.expect_file_chooser() as f:
            click('增量导入合并（JSON）')
        f.value.set_files(dict(name='bank.json',mimeType='application/json',buffer=json.dumps(backup).encode()))
        click('确认合并')
        p.get_by_text('✅').first.wait_for()
        p.goto(self.base+'bank?search=1')
        p.get_by_label('搜索题目').fill('松绿')
        click('搜索')
        p.locator('.bk-entry > summary').first.click()
        p.get_by_text('查看已收录的错题').first.wait_for()
        click('返回题库')
        click('演示卷一')
        click('按题号批量加入错题本')
        p.get_by_label('错题号',exact=True).fill('7')
        click('核对并加入')
        p.get_by_text('缺失或重复').wait_for()
        p.get_by_label('错题号',exact=True).fill('1')
        p.get_by_label('缺失科目').select_option('common_knowledge')
        p.once('dialog',lambda d:d.accept())
        click('核对并加入')
        p.get_by_text('跳过 1 道已收录题').wait_for()
        p.once('dialog',lambda d:d.accept())
        click('删除本卷')
        p.get_by_text('演示卷二',exact=True).wait_for()
        data=download()
        self.assertEqual(len(data['bankBooks']),1)
        self.assertEqual(len(data['bankQuestions']),1)
        self.assertEqual(self.bad,[])


if __name__=='__main__':
    unittest.main(verbosity=2)
