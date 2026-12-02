(() => {
  const narrow = matchMedia('(max-width:759px)');
  const wide = matchMedia('(min-width:1200px)');
  const root = document.documentElement;
  const navigation = document.querySelector('#navigationSplit');
  const library = document.querySelector('#librarySplit');
  const defaults = { navWidth:204, listWidth:300 };
  let widths = { ...defaults };
  try { widths = { ...widths, ...JSON.parse(localStorage.getItem('shinian:columns')) }; } catch {}

  function clamp(value,min,max) {
    return Math.max(min,Math.min(max,value));
  }
  function limits() {
    const nav = clamp(Number(widths.navWidth) || defaults.navWidth, 168, 280);
    return { navWidth:[168,280], listWidth:[220,Math.min(440,innerWidth-nav-440)] };
  }
  function paint() {
    const measured = limits();
    for (const [key,property,handle] of [['navWidth','--nav-width',navigation],['listWidth','--list-width',library]]) {
      const [min,max] = measured[key];
      const value = clamp(Number(widths[key]) || defaults[key],min,Math.max(min,max));
      root.style.setProperty(property,value+'px');
      handle.setAttribute('aria-valuemin',min);
      handle.setAttribute('aria-valuemax',Math.max(min,max));
      handle.setAttribute('aria-valuenow',value);
    }
    root.dataset.layout = narrow.matches ? 'narrow' : wide.matches ? 'wide' : 'medium';
  }
  function persist() {
    try { localStorage.setItem('shinian:columns',JSON.stringify(widths)); } catch {}
  }
  function bind(handle,key) {
    let drag = null;
    const update = value => { widths[key]=clamp(value,...limits()[key]); paint(); };
    handle.addEventListener('pointerdown',event=>{
      if(event.button!==0)return;
      drag={x:event.clientX,value:Number(handle.getAttribute('aria-valuenow'))};
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('dragging');
    });
    handle.addEventListener('pointermove',event=>{
      if(drag)update(drag.value+event.clientX-drag.x);
    });
    handle.addEventListener('lostpointercapture',()=>{
      if(!drag)return;
      drag=null;
      handle.classList.remove('dragging');
      persist();
    });
    handle.addEventListener('keydown',event=>{
      const [min,max]=limits()[key];
      const current=Number(handle.getAttribute('aria-valuenow'));
      const value={ArrowLeft:current-8,ArrowRight:current+8,Home:min,End:max}[event.key];
      if(value===undefined)return;
      event.preventDefault();
      update(value);
      persist();
    });
    handle.addEventListener('dblclick',()=>{update(defaults[key]);persist();});
  }
  bind(navigation,'navWidth');
  bind(library,'listWidth');
  window.addEventListener('resize',paint);
  paint();
  window.ShWindowLayout={ narrow };
})();
