const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const { NoteStore }=require('../store.cjs');
const {launch,close,saved,checks}=require('./electron-session.cjs');

(async()=>{
  const data=fs.mkdtempSync(path.join(checks,'v3-link-'));
  const store=new NoteStore(path.join(data,'library'));
  const id=store.create({title:'链接与嵌套列表',blocks:[{type:'text',
    text:'阅读材料\n步骤一\n子项\n步骤五',
    html:'<p><a href="https://example.com/old">阅读材料</a></p><ol start="3"><li>步骤一<ul><li>子项</li></ul></li><li value="5">步骤五</li></ol>'
  }]}).id;
  store.setSetting('initialized','1');
  store.setSetting('lastNote',id);
  store.close();
  const session=await launch({data});
  const {page}=session;
  try {
    await page.locator('.rich-text a').evaluate(anchor=>{
      anchor.closest('.rich-text').focus();
      const range=document.createRange();
      range.setStart(anchor.firstChild,1);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await page.locator('#formatLink').click();
    assert.equal(await page.locator('#linkInput').inputValue(),'https://example.com/old');
    await page.locator('#linkInput').fill('https://example.com/new');
    await page.locator('#linkForm button[type=submit]').click();
    await saved(page);
    assert.equal(await page.locator('.rich-text a').count(),1);
    assert.equal(await page.locator('.rich-text a').getAttribute('href'),'https://example.com/new');
    assert.equal(await page.locator('.rich-text ol').getAttribute('start'),'3');
    assert.equal(await page.locator('.rich-text ol > li').last().getAttribute('value'),'5');
    assert.equal(await page.locator('.rich-text ol ul li').textContent(),'子项');
    console.log('PASS: editing an existing link preserves its label, nested lists and item numbering.');
  } finally {await close(session);}
  const reopened=new NoteStore(path.join(data,'library'));
  assert.match(reopened.get(id).blocks[0].html,/https:\/\/example.com\/new/);
  reopened.close();
})().catch(error=>{console.error(error);process.exitCode=1;});
