const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, close, saved, root } = require('./electron-session.cjs');

(async()=>{
  const session=await launch({nativeWindow:true});
  const {app,page,data}=session;
  const note='网课速记：光线变化和植物生长。';
  const emit=channel=>app.evaluate(({BrowserWindow},name)=>BrowserWindow.getAllWindows()[0].webContents.send(name),channel);
  const state=()=>app.evaluate(({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows()[0];
    return {width:win.getBounds().width,maximized:win.isMaximized(),visible:win.isVisible(),pinned:win.isAlwaysOnTop()};
  });
  try {
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].maximize());
    assert.equal((await state()).maximized,true);
    await emit('quick-note');
    await page.waitForFunction(()=>document.body.classList.contains('compact-mode')&&document.activeElement?.matches('.rich-text'));
    assert.ok((await state()).width<=759);
    await page.locator('.rich-text').fill(note);
    await emit('prepare-hide');
    for(let i=0;i<20&&(await state()).visible;i++) await new Promise(r=>setTimeout(r,100));
    assert.equal((await state()).visible,false);
    const existing=await page.evaluate(()=>window.notesAPI.listPage({query:'网课速记'}));
    assert.equal(existing.total,1);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
    await page.locator('#compactToggle').evaluate(el=>el.click());
    await page.waitForFunction(()=>!document.body.classList.contains('compact-mode'));
    assert.equal((await state()).maximized,true);
    await page.locator('#alwaysOnTop').click();
    assert.equal((await state()).pinned,true);
    await saved(page);
    const measure=()=>app.evaluate(({app})=>app.getAppMetrics().map(({type,memory,cpu})=>({
      type, workingSetKiB:memory.workingSetSize,
      privateKiB:memory.privateBytes, cpuPercent:cpu.percentCPUUsage
    })));
    const samples=[];
    for(let seconds=0;seconds<=60;seconds+=15){
      if(seconds) await new Promise(resolve=>setTimeout(resolve,15000));
      samples.push({seconds,processes:await measure()});
    }
    assert.ok(fs.readdirSync(path.join(data,'自动备份')).some(name=>name.endsWith('.shinian')));
    assert.deepEqual(session.errors,[]);
    fs.mkdirSync(path.join(root,'v3-delivery'),{recursive:true});
    fs.writeFileSync(path.join(root,'v3-delivery','idle.json'),JSON.stringify({durationSeconds:60,samples},null,2));
    console.log('PASS: native maximize/compact/restore, pin, quick-note IPC focus and save/hide, 60-second sample and scheduled backup.');
  } finally {await close(session);}
})().catch(error=>{console.error(error);process.exitCode=1;});
