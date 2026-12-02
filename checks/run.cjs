const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const names=['store-check.cjs','desktop-check.cjs','editor-check.cjs','readability-check.cjs','package-check.cjs'];
const suites=[];
for(const name of names) {
  const started=Date.now();
  const result=spawnSync(process.execPath,[path.join(__dirname,name)],{cwd:root,encoding:'utf8',windowsHide:true,timeout:120000});
  const log=(result.stdout||'')+(result.stderr||'')+(result.error?String(result.error):'');
  process.stdout.write(log);
  suites.push({name,passed:result.status===0,durationMs:Date.now()-started,log});
}
const report={date:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),executedAt:new Date().toISOString(),platform:process.platform,node:process.version,suites,limitations:['Chromium IME 协议不能代替真实 Windows 中文输入法候选框验收。','拖入检查使用文件拖放事件，未操作 Windows 资源管理器。','未进行跨机器、大规模资料库或长期稳定性测试。']};
fs.mkdirSync(path.join(root,'portfolio'),{recursive:true});
fs.writeFileSync(path.join(root,'portfolio','checks.json'),JSON.stringify(report,null,2)+'\n');
if(suites.some(s=>!s.passed)) process.exitCode=1;
