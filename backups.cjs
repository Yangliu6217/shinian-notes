const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
const { NoteStore } = require('./store.cjs');

function runBackup(workerData) {
  return new Promise((resolve,reject)=>{
    const worker = new Worker(__filename,{workerData});
    worker.once('message',resolve);
    worker.once('error',reject);
    worker.once('exit',code=>{ if(code!==0) reject(new Error('自动备份进程退出。')); });
  });
}
const automaticBackup = (library,directory)=>runBackup({library,directory});
const exportBackup = (library,file)=>runBackup({library,file});

function writeSnapshot(library,file) {
  const source = Object.create(NoteStore.prototype);
  source.directory = library;
  source.mediaDirectory = path.join(library,'images');
  source.db = new DatabaseSync(path.join(library,'notes.sqlite'),{readOnly:true});
  try {
    source.db.exec('PRAGMA busy_timeout=5000; BEGIN');
    return source.exportBackup(file);
  } finally {
    source.db.close();
  }
}

function createDailyBackup(library, directory, date = new Date()) {
  fs.mkdirSync(directory,{recursive:true});
  const day = [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
  const name = day+'.shinian';
  const file = path.join(directory,name);
  if (!fs.existsSync(file)) writeSnapshot(library,file);
  const retained = fs.readdirSync(directory).filter(entry=>/^\d{4}-\d{2}-\d{2}\.shinian$/.test(entry)).sort().reverse();
  for(const old of retained.slice(7)) fs.unlinkSync(path.join(directory,old));
  return {file,day};
}

if(!isMainThread) {
  const {library,file,directory}=workerData;
  parentPort.postMessage(file ? writeSnapshot(library,file) : createDailyBackup(library,directory));
}
module.exports = { automaticBackup, createDailyBackup, exportBackup };
