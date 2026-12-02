const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {launch,saved,close,root} = require('./electron-session.cjs');
const {version} = require('../package.json');
const files=['main.cjs','preload.cjs','store.cjs','backups.cjs','ui/app.js','ui/rich-text.js','ui/index.html','ui/tokens.css','ui/components.css','ui/layout.css','ui/window-layout.js','ui/theme-init.js','ui/polish.css','ui/edition.css','ui/LUCIDE-LICENSE.txt','ui/square.svg','ui/square-check.svg'];
let session;
(async()=>{
  for(const packaged of ['拾念-'+version,'拾念-悬浮版-'+version]) {
    for(const file of files) assert.ok(fs.readFileSync(path.join(root,file)).equals(fs.readFileSync(path.join(root,'release',packaged,'resources','app',file))),packaged+': '+file+' 与源码不一致');
    session=await launch({packaged}); const {page,data}=session;
    await page.locator('#newNote').click();
    await page.locator('#title').fill(packaged+'成品检查');
    await page.locator('.rich-text').fill('成品启动和关闭前写入数据库。');
    await saved(page);
    await page.locator('.rich-text').fill('关闭前最后一行：中文与格式可以保留。');
    await close(session);
    const {NoteStore}=require('../store.cjs'); const store=new NoteStore(path.join(data,'library'));
    assert.equal(store.list({query:'关闭前最后一行'}).length,1); store.close();
    assert.deepEqual(session.errors,[]); session=null;
    console.log('PASS: '+packaged+'资源一致、独立启动、关闭前数据库写入。');
  }
})().catch(async error=>{console.error(error);if(session)await session.app.close().catch(()=>{});process.exitCode=1;});
