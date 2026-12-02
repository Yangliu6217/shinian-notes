const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {launch,close,root}=require('./electron-session.cjs');

(async()=>{
  const session=await launch({nativeWindow:true});
  const {page}=session;
  try {
    const cdp=await page.context().newCDPSession(page);
    const results=[];
    for(const [width,height,scale] of [[480,720,1],[1024,768,1.25],[1920,1080,1.5]]){
      const logicalWidth=Math.floor(width/scale);
      const logicalHeight=Math.floor(height/scale);
      await cdp.send('Emulation.clearDeviceMetricsOverride');
      await page.setViewportSize({width:logicalWidth,height:logicalHeight});
      await cdp.send('Emulation.setDeviceMetricsOverride',{
        width:logicalWidth,height:logicalHeight,deviceScaleFactor:scale,mobile:false
      });
      await page.waitForFunction(w=>Math.abs(innerWidth-w)<=2,logicalWidth);
      const rendered=await page.evaluate(()=>{
        const bar=document.querySelector('.format-toolbar');
        const bounds=bar.getBoundingClientRect();
        const controls=[...bar.querySelectorAll('button,select')].filter(el=>el.getClientRects().length);
        return {width:innerWidth,scale:devicePixelRatio,layout:document.documentElement.dataset.layout,
          fits:controls.length>0&&controls.every(el=>{
            const box=el.getBoundingClientRect();
            return box.right<=bounds.right+1&&box.bottom<=bounds.bottom+1;
          }),overflow:document.documentElement.scrollWidth>innerWidth};
      });
      assert.ok(Math.abs(rendered.scale-scale)<.001);
      assert.ok(rendered.fits&&!rendered.overflow,JSON.stringify(rendered));
      results.push({requested:[width,height],...rendered});
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    fs.writeFileSync(path.join(root,'v3-delivery','dpi-emulation.json'),JSON.stringify(results,null,2));
    console.log('PASS: Chromium 100%, 125%, 150% DPI emulation at representative widths.');
  } finally {await close(session);}
})().catch(error=>{console.error(error);process.exitCode=1;});
