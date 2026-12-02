// Test-only launcher. Each run owns a new data directory and communicates over
// Playwright's pipe; it does not attach to the user's running notes window.
const { _electron } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const checks = path.join(root, '.checks');
fs.mkdirSync(checks, { recursive:true });
async function launch({ data, packaged, entry=path.join(root,'main.cjs'), recordVideo, backup, nativeWindow=false, size={width:1380,height:900} } = {}) {
  data ||= fs.mkdtempSync(path.join(checks, 'session-'));
  const env = { ...process.env, SHINIAN_DATA_DIR:data, SHINIAN_HEADLESS:'1' };
  if(nativeWindow) env.SHINIAN_HEADLESS='0';
  delete env.ELECTRON_RUN_AS_NODE;
  let args = [], executablePath = require('electron');
  if (packaged) executablePath = path.join(root, 'release', packaged, '拾念.exe');
  else {
    const harness = path.join(data, 'harness.cjs');
    fs.mkdirSync(data, { recursive:true });
    fs.writeFileSync(harness, `const {dialog,BrowserWindow}=require('electron');
      ${nativeWindow ? "BrowserWindow.prototype.show=function(){this.setPosition(-10000,-10000);this.showInactive();};" : ''}
      const backup=${JSON.stringify(backup || path.join(data, 'backup.shinian'))};
      dialog.showSaveDialog=async()=>({canceled:false,filePath:backup});
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[backup]});
      dialog.showMessageBox=async()=>({response:0});
      require(${JSON.stringify(entry)});`);
    args = [harness];
  }
  const app = await _electron.launch({ executablePath, args, env, cwd:root, timeout:30000, recordVideo });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#document:not([hidden])');
    await app.evaluate(({BrowserWindow},size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width,size.height),size);
    return { app, page, data, errors };
  } catch (error) { await app.close(); throw error; }
}
const saved = page => page.waitForFunction(() => document.querySelector('#saveStatus').textContent.trim() === '已保存');
async function close(session) {
  const ended = session.app.waitForEvent('close');
  await session.app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].close());
  await ended;
}
module.exports = { launch, saved, close, root, checks };
