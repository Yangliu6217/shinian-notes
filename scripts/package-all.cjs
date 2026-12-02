const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {version}=require('../package.json');
for(const name of ['拾念-'+version,'拾念-悬浮版-'+version]) {
  const result=spawnSync(process.execPath,[path.join(__dirname,'package.cjs')],{env:{...process.env,SHINIAN_OUTPUT_DIR:path.resolve(__dirname,'..','release',name)},stdio:'inherit',windowsHide:true});
  if(result.status!==0) process.exit(result.status||1);
}
