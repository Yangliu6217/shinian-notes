const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu, nativeImage, screen, globalShortcut } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { NoteStore } = require('./store.cjs');
const { automaticBackup, exportBackup } = require('./backups.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: 'shinian-media', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let window, store, closing = false;
let backupTimer, backupState = '运行期间每天创建一份本机备份，保留最近 7 个备份日。';
function scheduleBackup(delay = 30000) {
  clearTimeout(backupTimer);
  backupTimer = setTimeout(async () => {
    try {
      await automaticBackup(store.directory,path.join(app.getPath('userData'),'自动备份'));
      backupState = '本机自动备份正常，保留最近 7 个备份日。';
      if(window) scheduleBackup(60*60*1000);
    } catch {
      backupState = '自动备份失败，将在 10 分钟后重试。也可以手动导出备份。';
      if(window) scheduleBackup(10*60*1000);
    }
  },delay);
  backupTimer.unref();
}
// The native Windows window used by our current runtime rejects the macOS
// floating level; normal preserves the requested TOPMOST flag on Windows.
const floatingLevel = process.platform === 'win32' ? 'normal' : 'floating';
const themeBackground = { paper:'#fdfbf7', forest:'#fbfdfb', ink:'#ffffff', night:'#101721', electric:'#fafaf5', berry:'#fff8ef' };
const titleOverlay = process.platform==='win32' && process.env.SHINIAN_HEADLESS!=='1';
function overlayFor(theme) {
  return {color:themeBackground[theme]||themeBackground.paper,symbolColor:theme==='night'?'#f1f5fa':'#2d2a26',height:32};
}
const provisional = new Set();
let quickKeyAvailable = false;
const preferences = { documentLeading:['1.65','1.75','1.9'], readingWidth:['640','720','840'], timeGrouping:['off','on'], editorFont:['16','18','20','22'], density:['standard','compact'], uiZoom:['0.9','1','1.1','1.25'] };
app.setName('拾念');
if (process.env.SHINIAN_HEADLESS === '1') app.disableHardwareAcceleration();
app.setPath('userData', process.env.SHINIAN_DATA_DIR ? path.resolve(process.env.SHINIAN_DATA_DIR) : path.join(app.getPath('appData'), '拾念'));
const locked = app.requestSingleInstanceLock();
if (!locked) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.whenReady().then(async () => {
    store = new NoteStore(path.join(app.getPath('userData'), 'library'));
    protocol.handle('shinian-media', request => {
      try { const url = new URL(request.url); if (url.hostname !== 'image') throw new Error(); return net.fetch(pathToFileURL(store.imagePath(url.pathname.slice(1))).href); }
      catch { return new Response('Not found', { status: 404 }); }
    });
    if (!store.getSetting('initialized')) {
      store.create({ title: '在这里，慢慢积累。', tags: ['使用指南'], blocks: [{ type: 'text', text: '欢迎来到拾念。\n\n这里可以保存突然出现的灵感，也可以写下值得回看的学习笔记。标题可以晚一点再想，先把思路留下来。\n\n照片可以拖进正文，或直接粘贴。它会出现在你正在写的位置，前后都可以继续写文字。\n\n左侧搜索会查找标题、正文、图片说明和标签。中文输入几个记得的词就可以；多个词用空格分开。\n\n所有内容自动保存在这台电脑。点左下角「资料与备份」，可以把笔记和照片一起导出。\n\n现在，试着新建一篇笔记。' }] }, 'shinian-welcome-v1');
      store.setSetting('initialized', '1');
    }
    Menu.setApplicationMenu(null);
    const compact = store.getSetting('compactMode') === '1';
    const boundsFor = (key, fallback, minWidth, minHeight, anchor = 'center') => {
      let bounds;
      try { bounds = JSON.parse(store.getSetting(key)); } catch { bounds = null; }
      if (!bounds || typeof bounds !== 'object' || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) bounds = { ...fallback };
      const area = Number.isFinite(bounds.x) && Number.isFinite(bounds.y) ? screen.getDisplayMatching(bounds).workArea : screen.getPrimaryDisplay().workArea;
      const display = area;
      const width = Math.min(display.width, Math.max(minWidth, bounds?.width || fallback.width));
      const height = Math.min(display.height, Math.max(minHeight, bounds?.height || fallback.height));
      const defaultX = anchor === 'right' ? display.x + display.width - width - 24 : display.x + (display.width - width) / 2;
      return { x: Math.max(display.x, Math.min(bounds?.x ?? defaultX, display.x + display.width - width)), y: Math.max(display.y, Math.min(bounds?.y ?? (display.y + (display.height - height) / 2), display.y + display.height - height)), width, height };
    };
    const bounds = compact ? boundsFor('compactBounds', { width: 420, height: 700 }, 360, 440, 'right') : boundsFor('windowBounds', { width: 1380, height: 900 }, 360, 440);
    window = new BrowserWindow({ ...bounds, minWidth: 360, minHeight: 440, ...(titleOverlay ? { titleBarStyle:'hidden', titleBarOverlay:overlayFor(store.getSetting('theme')) } : {}), backgroundColor: themeBackground[store.getSetting('theme')] || themeBackground.paper, title: '拾念 · 本地图文笔记', icon: path.join(__dirname, 'ui', 'icon.png'), show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, offscreen: process.env.SHINIAN_HEADLESS === '1' } });
    window.webContents.setZoomFactor(Number(store.getSetting('uiZoom')) || 1);
    window.setAlwaysOnTop(store.getSetting('alwaysOnTop') === '1', floatingLevel);
    for(const [event,active] of [['enter-full-screen',true],['leave-full-screen',false]])window.on(event,()=>window.webContents.send('fullscreen-state',active));
    window.once('ready-to-show', () => { if (process.env.SHINIAN_HEADLESS !== '1') window.show(); });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (url !== pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href) event.preventDefault(); });
    window.on('close', event => {
      if (closing) {
        const key = store.getSetting('compactMode') === '1' ? 'compactBounds' : 'windowBounds';
        store.setSetting(key, JSON.stringify(window.getNormalBounds()));
        return;
      }
      event.preventDefault();
      window.webContents.send('prepare-close');
    });
    window.on('closed', () => { window = null; clearTimeout(backupTimer); store.close(); });
    if(process.env.SHINIAN_HEADLESS!=='1' && !process.env.SHINIAN_DATA_DIR){
      quickKeyAvailable=globalShortcut.register('CommandOrControl+Alt+J',()=>{
        if(!window||window.webContents.isLoading())return;
        if(window.isVisible() && window.isFocused() && store.getSetting('compactMode')==='1'){
          window.webContents.send('prepare-hide');
          return;
        }
        if(window.isMinimized())window.restore();
        window.show();window.focus();
        window.webContents.send('quick-note');
      });
    }
    window.loadFile(path.join(__dirname, 'ui', 'index.html'));
    if(process.env.SHINIAN_HEADLESS!=='1') scheduleBackup();
    if (process.env.SHINIAN_DEBUG_PORT) window.webContents.openDevTools({ mode: 'detach' });
  }).catch(error => { dialog.showErrorBox('拾念未能启动', error.message); app.quit(); });
}

function handle(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    if (event.sender !== window?.webContents) throw new Error('无效的窗口请求。');
    try { return { ok: true, value: await fn(...args) }; }
    catch (error) { return { ok: false, error: error.message || '操作失败，请重试。' }; }
  });
}
handle('notes:list', options => store.list(options));
handle('notes:page', options => store.listPage(options));
handle('notes:stats', () => store.stats());
handle('tags:list', () => store.listTags());
handle('notes:get', id => store.get(id));
handle('notes:create', initial => {
  const note=store.create(initial);
  if(initial?.provisional)provisional.add(note.id);
  return note;
});
handle('notes:discard-untouched', id=>{
  if(!provisional.delete(id))return false;
  return store.discardUntouched(id);
});
handle('window:quick-key',()=>quickKeyAvailable);
handle('window:hide-compact',()=>{
  if(store.getSetting('compactMode')==='1') window.hide();
});
handle('notes:save', note => store.saveDraft(note));
handle('notes:write-draft', note => store.writeDraft(note));
handle('notes:recover-draft', (id, legacy) => store.recoverDraft(id,legacy));
handle('image:collect-orphans', protectedIds => store.collectOrphanedMedia(protectedIds));
handle('notes:delete', id => store.setDeleted(id, true));
handle('notes:restore', id => store.setDeleted(id, false));
handle('notes:permanently-delete', id => store.permanentlyDelete(id));
handle('image:add', (bytes, name) => {
  const buffer = Buffer.from(bytes);
  if (buffer.length > 25 * 1024 * 1024 || nativeImage.createFromBuffer(buffer).isEmpty()) throw new Error('这张图片无法读取，或大于 25 MB。');
  return store.addImage(buffer, name);
});
handle('backup:export', async () => {
  const result = await dialog.showSaveDialog(window, { title: '导出完整资料备份', defaultPath: `拾念备份-${new Date().toISOString().slice(0,10)}.shinian`, filters: [{ name: '拾念备份', extensions: ['shinian'] }] });
  if (result.canceled) return null;
  return { ...await exportBackup(store.directory,result.filePath), path: result.filePath };
});
handle('backup:import', async () => {
  const selected = await dialog.showOpenDialog(window, { title: '导入拾念备份', properties: ['openFile'], filters: [{ name: '拾念备份', extensions: ['shinian'] }] });
  if (selected.canceled) return null;
  const confirmed = await dialog.showMessageBox(window, { type: 'question', title: '导入资料', message: '将备份中的笔记与当前资料库合并。', detail: '同一篇笔记会保留更新时间较新的版本。现有笔记会保留。', buttons: ['导入', '取消'], defaultId: 0, cancelId: 1 });
  if (confirmed.response !== 0) return null;
  return store.importBackup(selected.filePaths[0]);
});
handle('link:open', async address => {
  const url=new URL(address);
  if (!['https:','http:','mailto:'].includes(url.protocol)) throw new Error('仅支持网页或电子邮件链接。');
  await shell.openExternal(url.href);
});
handle('library:info', () => ({ directory: store.directory, version: app.getVersion(), backupState }));
handle('library:open', async () => { const error = await shell.openPath(store.directory); if (error) throw new Error(error); return true; });
handle('settings:get', key => ['lastNote', 'theme'].includes(key) || Object.hasOwn(preferences,key) ? store.getSetting(key) : null);
handle('settings:set', (key, value) => {
  if (key === 'lastNote') store.setSetting(key, String(value).slice(0,80));
  else if (key === 'theme') {
    if (!['paper', 'forest', 'ink', 'night', 'electric', 'berry'].includes(value)) throw new Error('无法识别这个主题。');
    store.setSetting(key, value);
    window.setBackgroundColor(themeBackground[value]);
    if(titleOverlay)window.setTitleBarOverlay(overlayFor(value));
  } else if (Object.hasOwn(preferences,key)) {
    const setting=String(value);
    if (!preferences[key].includes(setting)) throw new Error('不支持的设置值。');
    store.setSetting(key,setting);
    if(key==='uiZoom')window.webContents.setZoomFactor(Number(setting));
  }
  return true;
});
handle('window:fullscreen',()=>{window.setFullScreen(!window.isFullScreen());});
handle('window:state', () => ({ compact: store.getSetting('compactMode') === '1', alwaysOnTop: store.getSetting('alwaysOnTop') === '1' }));
handle('window:set-always-on-top', value => {
  const enabled = Boolean(value);
  window.setAlwaysOnTop(enabled, floatingLevel);
  store.setSetting('alwaysOnTop', enabled ? '1' : '0');
  return { compact: store.getSetting('compactMode') === '1', alwaysOnTop: enabled };
});
handle('window:set-compact', async value => {
  const compact = Boolean(value);
  const current = window.getNormalBounds();
  if (window.isFullScreen()) {
    await new Promise(resolve => {
      window.once('leave-full-screen', resolve);
      window.setFullScreen(false);
    });
  }
  if (compact) {
    store.setSetting('restoreMaximized', window.isMaximized() ? '1' : '0');
  }
  if (window.isMaximized()) window.unmaximize();
  if (compact) {
    store.setSetting('windowBounds', JSON.stringify(current));
    let previous;
    try { previous=JSON.parse(store.getSetting('compactBounds')); } catch {}
    const validPosition=Number.isFinite(previous?.x)&&Number.isFinite(previous?.y);
    const area=screen.getDisplayMatching(validPosition?previous:current).workArea;
    const width=Math.min(area.width,Math.max(360,Math.min(759,previous?.width||420)));
    const height=Math.min(area.height,Math.max(440,previous?.height||720));
    const bounds = { x: Math.max(area.x, Math.min(validPosition?previous.x:current.x+current.width-width, area.x+area.width-width)), y: Math.max(area.y, Math.min(validPosition?previous.y:current.y, area.y+area.height-height)), width, height };
    store.setSetting('compactBounds', JSON.stringify(bounds));
    window.setMinimumSize(360, 440);
    window.setBounds(bounds);
  } else {
    store.setSetting('compactBounds', JSON.stringify(current));
    let bounds;
    try { bounds = JSON.parse(store.getSetting('windowBounds')); } catch { bounds = { width: 1380, height: 900 }; }
    const area = bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y) ? screen.getDisplayMatching(bounds).workArea : screen.getDisplayMatching(current).workArea;
    const width = Math.min(area.width, Math.max(360, bounds?.width || 1380));
    const height = Math.min(area.height, Math.max(440, bounds?.height || 900));
    bounds = { x: Math.max(area.x, Math.min(bounds?.x ?? area.x + 60, area.x + area.width - width)), y: Math.max(area.y, Math.min(bounds?.y ?? area.y + 40, area.y + area.height - height)), width, height };
    window.setMinimumSize(360, 440);
    window.setBounds(bounds);
    if (store.getSetting('restoreMaximized') === '1') window.maximize();
  }
  store.setSetting('compactMode', compact ? '1' : '0');
  return { compact, alwaysOnTop: store.getSetting('alwaysOnTop') === '1' };
});
ipcMain.on('close-ready', (event, success) => { if (event.sender === window?.webContents && success) { closing = true; window.close(); } });
app.on('window-all-closed', () => app.quit());

app.on('will-quit',()=>globalShortcut.unregisterAll());
