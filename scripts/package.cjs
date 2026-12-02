const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const {version} = require(path.join(root,'package.json'));
const output = path.resolve(process.env.SHINIAN_OUTPUT_DIR || path.join(root,'release','拾念'));
const runtime = path.join(root,'node_modules','electron','dist');
if (!fs.existsSync(path.join(runtime,'electron.exe'))) throw new Error('请先运行 npm install。');
fs.mkdirSync(output,{recursive:true});
fs.cpSync(runtime,output,{recursive:true});
const application = path.join(output,'resources','app');
fs.mkdirSync(application,{recursive:true});
for (const file of ['main.cjs','preload.cjs','store.cjs','backups.cjs']) fs.copyFileSync(path.join(root,file),path.join(application,file));
fs.cpSync(path.join(root,'ui'),path.join(application,'ui'),{recursive:true});
fs.writeFileSync(path.join(application,'package.json'),JSON.stringify({name:'shinian-notes',productName:'拾念',version,main:'main.cjs'}));
const exe = path.join(output,'拾念.exe');
if (fs.existsSync(exe)) fs.unlinkSync(exe);
fs.renameSync(path.join(output,'electron.exe'),exe);
fs.copyFileSync(path.join(root,'使用说明.md'),path.join(output,'使用说明.md'));
require('rcedit').rcedit(exe,{
  icon:path.join(root,'ui','icon.ico'),
  'file-version':version,
  'product-version':version,
  'version-string':{ProductName:'拾念',FileDescription:'拾念 · 本地图文笔记',CompanyName:'Shinian',OriginalFilename:'拾念.exe',InternalName:'Shinian'}
}).then(()=>console.log(`可直接运行：${exe}`)).catch(error=>{console.error(error);process.exitCode=1;});
