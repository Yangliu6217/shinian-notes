const { contextBridge, ipcRenderer } = require('electron');
const invoke = async (channel, ...args) => {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
contextBridge.exposeInMainWorld('notesAPI', {
  list: options => invoke('notes:list', options), stats: () => invoke('notes:stats'),
  listPage: options => invoke('notes:page', options),
  get: id => invoke('notes:get', id), create: initial => invoke('notes:create', initial),
  save: note => invoke('notes:save', note), remove: id => invoke('notes:delete', id), restore: id => invoke('notes:restore', id),
  writeDraft: note => invoke('notes:write-draft',note), recoverDraft: (id, legacy) => invoke('notes:recover-draft',id,legacy),
  permanentlyDelete: id => invoke('notes:permanently-delete', id),
  discardUntouched: id => invoke('notes:discard-untouched',id),
  quickKeyAvailable: () => invoke('window:quick-key'),
  onQuickNote: callback => ipcRenderer.on('quick-note',()=>callback()),
  onPrepareHide: callback => ipcRenderer.on('prepare-hide',()=>callback()),
  hideCompact: () => invoke('window:hide-compact'),
  listTags: () => invoke('tags:list'),
  addImage: (bytes, name) => invoke('image:add', bytes, name),
  collectOrphanedMedia: ids => invoke('image:collect-orphans',ids),
  exportBackup: () => invoke('backup:export'), importBackup: () => invoke('backup:import'),
  openLink: url => invoke('link:open', url),
  info: () => invoke('library:info'), openLibrary: () => invoke('library:open'),
  getSetting: key => invoke('settings:get', key), setSetting: (key, value) => invoke('settings:set', key, value),
  toggleFullScreen: () => invoke('window:fullscreen'),
  onFullScreenChange: callback => ipcRenderer.on('fullscreen-state',(_,active)=>callback(active)),
  getWindowState: () => invoke('window:state'), setAlwaysOnTop: value => invoke('window:set-always-on-top', value),
  setCompactMode: value => invoke('window:set-compact', value),
  onPrepareClose: callback => ipcRenderer.on('prepare-close', () => callback()), readyToClose: success => ipcRenderer.send('close-ready', success)
});
