const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, saved, close, root, checks } = require('./electron-session.cjs');
let session;
async function select(page, selector, start = 0, end) {
  await page.locator(selector).first().evaluate((el, {start,end}) => {
    el.focus();
    const range = document.createRange();
    if (end === undefined) { range.selectNodeContents(el); range.collapse(false); }
    else { range.setStart(el.firstChild,start); range.setEnd(el.firstChild,end); }
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
  }, {start,end});
}
(async () => {
  session = await launch({nativeWindow:true}); const {page,app,data} = session;
  await page.locator('#newNote').click();
  await page.locator('#title').fill('富文本与中文组合输入回归');
  const editor = page.locator('.rich-text');
  await editor.fill('重点内容\n第一项\n第二项');
  await select(page,'.rich-text',0,4);
  await page.locator('#formatBold').click();
  assert.equal(await editor.locator('b,strong').innerText(),'重点内容');
  await editor.evaluate(el => {el.focus();const r=document.createRange();r.selectNodeContents(el);getSelection().removeAllRanges();getSelection().addRange(r);});
  await page.locator('#formatNumbered').click();
  assert.equal(await editor.locator('ol').count(),1);
  const beforeItems = await editor.locator('li').count();
  await select(page,'.rich-text li');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('新的一项');
  assert.equal(await editor.locator('li').count(),beforeItems+1);
  await saved(page);
  const richHtml = await editor.innerHTML();
  await page.reload(); await page.waitForSelector('.rich-text ol');
  assert.equal(await page.locator('.rich-text').innerHTML(),richHtml);
  assert.equal(await page.evaluate(()=>window.RichText.sanitize('<p onclick="bad()"><strong>保留</strong><script>bad()</script><img src=x onerror="bad()"></p>')),'<p><strong>保留</strong></p>');
  console.log('PASS: 加粗、序号、原生回车续项、保存与重载格式保留。');

  // Actual Chromium IME protocol, not merely dispatching a synthetic input event.
  await page.locator('.rich-text').fill(Array.from({length:65},(_,i)=>`第${i+1}行：整理想法，保留理解的过程。`).join('\n'));
  await saved(page); await select(page,'.rich-text');
  const cdp = await page.context().newCDPSession(page);
  const scrolls = [];
  for (const text of ['n','ni','ni h','ni hao']) {
    await cdp.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
    await page.waitForTimeout(180);
    scrolls.push(await page.locator('#documentScroll').evaluate(el => { const caret=getSelection().getRangeAt(0).getBoundingClientRect(), viewport=el.getBoundingClientRect(); return {top:el.scrollTop,caretTop:caret.top,caretBottom:caret.bottom,viewportTop:viewport.top,viewportBottom:viewport.bottom}; }));
  }
  assert.ok(scrolls.every(s=>s.top>500&&s.caretTop>=s.viewportTop-2&&s.caretBottom<=s.viewportBottom+2)&&Math.max(...scrolls.map(s=>s.top))-Math.min(...scrolls.map(s=>s.top))<80, JSON.stringify(scrolls));
  await cdp.send('Input.insertText',{text:'你好'});
  await saved(page);
  assert.ok((await page.locator('.rich-text').innerText()).endsWith('你好'));
  const id = await page.locator('.note-card.selected').getAttribute('data-note');
  assert.ok((await page.evaluate(id=>window.notesAPI.get(id),id)).blocks[0].text.endsWith('你好'));
  console.log('PASS: Chromium 组合输入四阶段长文不跳顶；确认中文后写入数据库。');

  // Clipboard paste uses Electron's native clipboard with a test image.
  await app.evaluate(async ({clipboard,ClipboardItem}) => {
    globalThis.__checkClipboard = await Promise.all((await clipboard.read()).map(async item =>
      new ClipboardItem(Object.fromEntries(await Promise.all(item.types.map(async type => [type,await item.getType(type)]))))));
  });
  try {
    await app.evaluate(async ({clipboard,ClipboardItem,nativeImage},file) => {
      await clipboard.write([new ClipboardItem({'image/png':new Blob([nativeImage.createFromPath(file).toPNG()],{type:'image/png'})})]);
    },path.join(root,'ui','icon.png'));
    await select(page,'.rich-text');
    await page.keyboard.press('Control+v');
    await page.waitForSelector('.image-block');
  } finally {
    await app.evaluate(async ({clipboard}) => {if(globalThis.__checkClipboard.length)await clipboard.write(globalThis.__checkClipboard);else clipboard.clear();delete globalThis.__checkClipboard;});
  }
  await saved(page);
  assert.equal(await page.locator('.image-block').count(),1);
  await page.locator('.image-caption').fill(Array.from({length:25},()=> '照片说明中的长段落').join('\n'));
  await page.locator('.image-caption').evaluate(el=>{el.focus();el.setSelectionRange(el.value.length,el.value.length);});
  await page.keyboard.insertText('末尾');
  const captionScroll = await page.locator('#documentScroll').evaluate(el=>el.scrollTop);
  for (let i=0;i<4;i++) await page.keyboard.insertText('字');
  assert.ok(await page.locator('#documentScroll').evaluate(el=>el.scrollTop)>=captionScroll-5,'说明文字测高不能缩短父容器并跳顶');
  const png = fs.readFileSync(path.join(root,'ui','icon.png')).toString('base64');
  await page.locator('.workspace').evaluate((el,png)=>{const data=new DataTransfer();data.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'拖入.png',{type:'image/png'}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));},png);
  await page.waitForFunction(()=>document.querySelectorAll('.image-block').length===2);
  await saved(page);
  console.log('PASS: 原生剪贴板粘图、拖入事件插图、照片说明长文测高。');

  await page.locator('#tagInput').fill('学习'); await page.locator('#tagInput').press('Enter'); await saved(page);
  await page.locator('#newNote').click(); await page.locator('#tagInput').click();
  await page.locator('[data-select-tag="学习"]').click(); await saved(page);
  assert.ok((await page.evaluate(()=>window.notesAPI.list({tag:'学习'}))).length===2);
  const removedId=await page.locator('.note-card.selected').getAttribute('data-note');
  await page.locator('#moreButton').click(); await page.locator('#deleteNote').click(); await page.locator('#confirmDelete').click();
  await page.locator('[data-view="trash"]').click(); await page.waitForSelector('#trashBanner:not([hidden])');
  assert.equal(await page.locator('#formatBold').isDisabled(),true);
  assert.equal(await page.locator('.rich-text').getAttribute('contenteditable'),'false');
  await page.locator('#permanentDeleteNote').click();
  await page.locator('#cancelPermanentDelete').click();
  assert.ok(await page.evaluate(id=>window.notesAPI.get(id),removedId));
  await page.locator('#permanentDeleteNote').click(); await page.locator('#confirmPermanentDelete').click();
  await page.waitForFunction(()=>document.querySelector('#trashCount').textContent==='0');
  assert.equal(await page.evaluate(async id=>{try{await window.notesAPI.get(id);return false;}catch{return true;}},removedId),true);
  await page.locator('[data-view="all"]').click();
  await page.locator('#newNote').click();
  console.log('PASS: 回收站只读、彻底删除取消与确认路径。');
  await page.locator('#settingsButton').click();
  for (const theme of ['paper','forest','ink','night','electric','berry']) {
    await page.locator(`[data-theme-choice="${theme}"]`).click();
    await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme,theme);
  }
  await page.locator('#backupDialog .close-dialog').click();
  await page.locator('#compactToggle').click();
  await page.waitForFunction(()=>document.body.classList.contains('compact-mode'));
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(360,500));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.ok(await page.locator('#formatNumbered').isVisible());
  await page.locator('#moreButton').click();
  await page.locator('[data-proxy=alwaysOnTop]').click();
  await page.waitForFunction(()=>document.querySelector('#alwaysOnTop').getAttribute('aria-pressed')==='true');
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isAlwaysOnTop()),true);
  console.log('PASS: 已有标签选择、六套主题、360 px 小窗、真实窗口置顶。');

  // Close while composition is still active; explicit settle must capture it.
  await page.locator('.rich-text').fill('关闭前中文：'); await select(page,'.rich-text');
  await cdp.send('Input.imeSetComposition',{text:'最后一句',selectionStart:4,selectionEnd:4});
  const closingId = await page.locator('.note-card.selected').getAttribute('data-note');
  await close(session); session=null;
  const {NoteStore}=require('../store.cjs'); const store=new NoteStore(path.join(data,'library'));
  assert.match(store.get(closingId).blocks[0].text,/最后一句/); store.close();
  console.log('PASS: 组合输入尚未结束时关闭窗口，当前可见文字仍写入数据库。');
})().catch(async error=>{console.error(error);if(session)await session.app.close().catch(()=>{});process.exitCode=1;});
