const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { execFileSync } = require('node:child_process');
const { NoteStore } = require('../store.cjs');
const { automaticBackup, createDailyBackup } = require('../backups.cjs');
const { launch, close, saved, checks, root } = require('./electron-session.cjs');

const data = fs.mkdtempSync(path.join(checks,'v3-recovery-'));
const library = path.join(data,'library');
const backups = path.join(data,'automatic');
const text = '异常退出后需要恢复的最后一段。';
const image = fs.readFileSync(path.join(root,'portfolio','assets','study-card.png'));

(async()=>{
  let session = await launch({data});
  const id = await session.page.locator('.note-card.selected').getAttribute('data-note');
  // Delay normal autosave while the durable draft still goes through the real IPC.
  await session.page.evaluate(()=>{
    const original=window.setTimeout;
    window.setTimeout=(callback,delay,...args)=>original(callback,delay===650?15000:delay,...args);
  });
  await session.page.locator('.rich-text').fill(text);
  const db=new DatabaseSync(path.join(library,'notes.sqlite'),{readOnly:true});
  try {
    for(let i=0;i<40&&!db.prepare('SELECT 1 FROM settings WHERE key=?').get('draft:'+id);i++) {
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.match(db.prepare('SELECT value FROM settings WHERE key=?').get('draft:'+id).value,new RegExp(text));
    assert.ok(!db.prepare('SELECT body FROM notes WHERE id=?').get(id).body.includes(text));
  } finally { db.close(); }
  const pid=await session.app.evaluate(()=>process.pid);
  execFileSync('taskkill.exe',['/PID',String(pid),'/T','/F'],{windowsHide:true});
  session=await launch({data});
  try {
    await session.page.waitForFunction(text=>document.querySelector('.rich-text')?.textContent.includes(text),text);
    await saved(session.page);
    const failure=new DatabaseSync(path.join(library,'notes.sqlite'));
    try {
      failure.exec("CREATE TRIGGER simulated_save_failure BEFORE UPDATE ON notes BEGIN SELECT RAISE(ABORT,'simulated disk error'); END;");
      await session.page.locator('.rich-text').fill(text+' 失败后重试');
      await session.page.locator('#retrySave').waitFor();
      failure.exec('DROP TRIGGER simulated_save_failure');
      await session.page.locator('#retrySave').click();
      await saved(session.page);
      assert.match(failure.prepare('SELECT body FROM notes WHERE id=?').get(id).body,/失败后重试/);
    } finally {
      failure.exec('DROP TRIGGER IF EXISTS simulated_save_failure');
      failure.close();
    }
    await session.page.locator('.rich-text').fill(text+' 第一次编辑');
    await session.page.locator('.rich-text').fill(text+' 第二次编辑');
    await session.page.locator('#newNote').click();
    const previous=await session.page.evaluate(id=>window.notesAPI.get(id),id);
    assert.match(previous.body,/第二次编辑/);
  } finally { await close(session); }

  const source=new NoteStore(library);
  const original=source.get(id);
  assert.match(original.body,/第二次编辑/);
  assert.equal(source.getSetting('draft:'+id),undefined);
  source.writeDraft({...original,title:'冲突草稿'});
  const updated=source.save({...original,title:'较新的正文'});
  const recovered=source.get(source.recoverDraft(id).copyId);
  assert.match(recovered.title,/冲突草稿/);
  assert.equal(source.get(id).title,updated.title);
  assert.equal(source.recoverDraft(id),null);
  assert.equal(source.save(updated).updated,updated.updated);
  const photo=source.addImage(image,'样本.png');
  const pictured=source.create({title:'备份校验',blocks:[{type:'image',mediaId:photo.id,caption:'样本'}],tags:['观察'],favorite:true});
  const unused=source.addImage(Buffer.concat([image,Buffer.from([1])]),'尚未插入.png');
  const kept=source.addImage(Buffer.concat([image,Buffer.from([2])]),'待恢复.png');
  const future=Date.now()+8*24*60*60*1000;
  source.writeDraft({...updated,blocks:[...updated.blocks,{type:'image',mediaId:kept.id}]});
  source.collectOrphanedMedia([],future);
  assert.ok(!fs.existsSync(path.join(source.mediaDirectory,unused.id)));
  assert.ok(fs.existsSync(source.imagePath(kept.id)));
  assert.ok(fs.existsSync(source.imagePath(photo.id)));
  source.close();
  const result=await automaticBackup(library,backups);
  const restored=new NoteStore(path.join(data,'restored'));
  assert.ok(restored.importBackup(result.file).count>=3);
  assert.deepEqual(restored.get(pictured.id).blocks,pictured.blocks);
  assert.deepEqual(restored.get(pictured.id).tags,pictured.tags);
  assert.ok(restored.get(pictured.id).favorite);
  assert.deepEqual(fs.readFileSync(restored.imagePath(photo.id)),image);
  restored.close();
  for(let i=1;i<=8;i++) createDailyBackup(library,backups,new Date(2025,0,i,12));
  assert.equal(fs.readdirSync(backups).filter(name=>name.endsWith('.shinian')).length,7);
  assert.ok(fs.existsSync(result.file));
  console.log('PASS: forced exit before save, failed write and retry, rapid switching, revision conflict, no-op timestamps, orphan cleanup, backup worker, restore and seven-day retention.');
})().catch(error=>{console.error(error);process.exitCode=1;});
