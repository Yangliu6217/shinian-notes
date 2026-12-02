const {launch,close,root,checks}=require('./electron-session.cjs');
const path=require('node:path');const fs=require('node:fs');const assert=require('node:assert/strict');
function luminance(color){const rgb=color.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;}
function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
let session;const results=[];
(async()=>{
  session=await launch();const {page,app}=session;
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const theme of ['paper','forest','ink','night','electric','berry']){
    await page.locator('#settingsButton').click();await page.locator(`[data-theme-choice="${theme}"]`).click();
    await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme,theme);
    await page.locator('#backupDialog .close-dialog').click();
    const colors=await page.evaluate(()=>{
      const body=getComputedStyle(document.querySelector('.rich-text')),meta=getComputedStyle(document.querySelector('.document-meta'));
      const probe=document.createElement('span');probe.style.color='var(--page)';document.body.append(probe);const background=getComputedStyle(probe).color;probe.remove();
      const canvas=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
      const rgb=(fg,bg)=>{
        canvas.clearRect(0,0,1,1);
        if(bg){canvas.fillStyle=bg;canvas.fillRect(0,0,1,1);}
        canvas.fillStyle=fg;canvas.fillRect(0,0,1,1);
        return 'rgb('+[...canvas.getImageData(0,0,1,1).data].slice(0,3).join(',')+')';
      };
      const pair=(selector,surface)=>{
        const style=getComputedStyle(document.querySelector(selector));
        const bg=rgb(style.backgroundColor,surface);
        return [rgb(style.color,bg),bg];
      };
      const listSurface=getComputedStyle(document.querySelector('.library')).backgroundColor;
      return {body:body.color,meta:meta.color,background,fontSize:body.fontSize,
        primary:pair('#newNote',background),selected:pair('.note-card.selected',listSurface),
        listText:[rgb(getComputedStyle(document.querySelector('.card-excerpt')).color),rgb(listSurface)],
        saveStatus:pair('#saveStatus',background)};
    });
    const record={theme,...colors,bodyContrast:contrast(colors.body,colors.background),metaContrast:contrast(colors.meta,colors.background)};
    assert.equal(colors.fontSize,'16px');assert.ok(record.bodyContrast>=4.5,theme+' 正文对比度');assert.ok(record.metaContrast>=4.5,theme+' 文档日期对比度');
    record.componentContrast=Object.fromEntries(['primary','selected','listText','saveStatus'].map(key=>[key,contrast(...colors[key])]));
    for(const [key,value] of Object.entries(record.componentContrast))assert.ok(value>=4.5,theme+' '+key+' '+value);
    const primary=page.locator('#newNote');
    const backgroundColor=()=>primary.evaluate(el=>getComputedStyle(el).backgroundColor);
    await page.mouse.move(1,1);
    await page.waitForTimeout(180);
    const rest=await backgroundColor();
    await primary.hover();
    await page.waitForFunction(color=>getComputedStyle(document.querySelector('#newNote')).backgroundColor!==color,rest);
    const aria=await page.locator('#formatBold').getAttribute('aria-label');
    assert.ok(aria && await page.locator('#formatBold use').getAttribute('href')==='#i-bold');
    await page.keyboard.press('Tab');await page.locator('.rich-text').focus();
    assert.notEqual(await page.locator('.rich-text').evaluate(el=>getComputedStyle(el).boxShadow),'none',theme+' 正文应有键盘焦点');
    await page.screenshot({path:path.join(checks,`readability-${theme}.png`)});
    await page.locator('#compactToggle').click();await page.waitForFunction(()=>document.body.classList.contains('compact-mode'));
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(360,500));
    assert.equal(await page.locator('.rich-text').evaluate(el=>getComputedStyle(el).fontSize),'16px');
    assert.equal(await page.locator('#saveStatus').isVisible(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.equal(await page.locator('#saveStatus').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}),true);
    await page.screenshot({path:path.join(checks,`readability-${theme}-compact.png`)});
    await page.locator('#moreButton').click();await page.locator('[data-proxy=compactToggle]').click();await page.waitForFunction(()=>!document.body.classList.contains('compact-mode'));
    results.push(record);
  }
  await close(session);session=null;
  fs.writeFileSync(path.join(root,'portfolio','readability-check.json'),JSON.stringify({date:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),executedAt:new Date().toISOString(),passed:true,scope:'六主题正文、日期、选中列表、摘要、保存状态及主按钮的对比度，检查悬停、图标、焦点与小窗。',results},null,2)+'\n');
  console.log('PASS: 六主题正文、日期、选中列表、摘要、保存状态、主按钮对比度，以及悬停、图标、键盘焦点和小窗。');
})().catch(async error=>{console.error(error);if(session)await session.app.close().catch(()=>{});process.exitCode=1;});
