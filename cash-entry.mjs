// Also usable by the host Cash anchor. No dependency on Godot or identity.
export function bindCash(button, base = location.origin, select) {
  const menu = document.createElement('nav');
  menu.id = 'cash-shortcuts';
  menu.setAttribute('aria-label','Cash shortcuts');
  menu.hidden = true;
  const dialog=button.closest('dialog');
  (dialog||document.body).append(menu);
  if(dialog&&menu.showPopover)menu.popover='manual';
  button.setAttribute('aria-controls',menu.id);
  button.setAttribute('aria-expanded','false');
  button.setAttribute('aria-keyshortcuts','ArrowDown');
  button.title='Hold or press ↓ for Cash shortcuts';
  button.style.touchAction='manipulation';
  button.style.webkitTouchCallout='none';
  button.style.userSelect='none';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let timer, start, suppress=false;
  for (const [station,label] of Object.entries({balance:'Balance',add:'Buy',send:'Send',receive:'Receive',activity:'History'})) {
    const link=document.createElement('a');
    link.href=new URL('/?view=account&station='+station,base);
    link.textContent=label;
    if(select)link.addEventListener('click',e=>{
      if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
      e.preventDefault();close();select(station);
    });
    link.style.cssText='display:grid;place-items:center;color:#1bfd9c;background:black;border:1px solid #1bfd9c;border-radius:24px;text-decoration:none;font:600 15px system-ui;min-height:44px;box-shadow:0 0 20px #1bfd9c24';
    menu.append(link);
  }
  function close(){
    clearTimeout(timer);
    start=null;
    if(menu.hidden)return;
    if(menu.getAnimations&&!motion.matches&&!dialog){
      for(const link of menu.children)link.getAnimations().forEach(a=>a.cancel());
    }
    button.setAttribute('aria-expanded','false');
    if(menu.hidePopover&&menu.matches(':popover-open'))menu.hidePopover();
    menu.hidden=true;
    menu.style.display='none';
  }
  function open(){
    suppress=true;
    if(button.matches('.project-planet'))button.dataset.held='true';
    const r=button.getBoundingClientRect(), x=r.left+r.width/2,y=r.top+r.height/2;
    const left=Math.max(8,Math.min(innerWidth-148,x+(x>innerWidth/2?-212:72)));
    const top=Math.max(8,Math.min(innerHeight-278,y-135));
    menu.hidden=false;
    menu.style.cssText='position:fixed;inset:auto;margin:0;border:0;padding:0;background:transparent;z-index:2147483646;display:grid;gap:8px;width:140px;max-height:calc(100dvh - 16px);overflow:auto;left:'+left+'px;top:'+top+'px';
    if(menu.popover&&!menu.matches(':popover-open'))menu.showPopover();
    button.setAttribute('aria-expanded','true');
    if(!motion.matches)Array.from(menu.children).forEach((item,i)=>{
      const a=item.getBoundingClientRect();
      item.animate([{transform:'translate('+(x-a.x-70)+'px,'+(y-a.y-22)+'px) scale(.25)',opacity:0},{transform:'none',opacity:1}],{duration:185,delay:i*26,fill:'backwards'});
    });
    menu.firstChild.focus({preventScroll:true});
  }
  button.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    close(); suppress=false;
    start=e;button.setPointerCapture(e.pointerId);
    timer=setTimeout(open,510);
  });
  document.addEventListener('pointermove',e=>{
    if(start&&menu.hidden&&Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>9){clearTimeout(timer);suppress=true;}
  });
  document.addEventListener('pointercancel',()=>{if(start){close();suppress=true;}},true);
  document.addEventListener('pointerup',e=>{
    if(!start||e.pointerId!==start.pointerId)return;
    clearTimeout(timer);start=null;
    if(suppress&&!button.matches('.project-planet')){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  button.addEventListener('click',e=>{
    if(suppress&&e.detail){e.preventDefault();e.stopImmediatePropagation();}
    suppress=false;
  },true);
  button.addEventListener('contextmenu',e=>{e.preventDefault();clearTimeout(timer);open();});
  button.addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();open();}});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){close();button.focus();}});
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target)&&!button.contains(e.target))close();},true);
  window.addEventListener('blur',close);
  dialog?.addEventListener('close',close);
  window.addEventListener('resize',close);
}

export function launch(frame,onReady){
  const cover=document.querySelector('#cash-start'),coin=document.querySelector('#coin'),status=document.querySelector('#world-status');
  document.body.classList.add('cash-loading');
  for(let i=-7;i<=7;i++){
    const layer=document.createElement('i');
    layer.style.transform='translateZ('+i+'px)'+(i===-7?' rotateY(180deg)':'');
    coin.append(layer);
  }
  function chime(){
    if(!window.AudioContext || cover.hidden)return;
    const audio=new AudioContext();
    for(const frequency of [110,220,329.63,659.25]){
      const osc=audio.createOscillator(), gain=audio.createGain();
      osc.frequency.value=frequency;
      gain.gain.setValueAtTime(0,audio.currentTime);
      gain.gain.linearRampToValueAtTime(.028,audio.currentTime+.08);
      gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+1.6);
      osc.connect(gain).connect(audio.destination);osc.start();osc.stop(audio.currentTime+1.7);
    }
    setTimeout(()=>audio.close(),1900);
  }
  cover.addEventListener('pointerdown',chime,{once:true});
  function failure(){status.textContent='Cash 3D unavailable. Reload to retry.';}
  const timeout=setTimeout(()=>{status.textContent='Still opening Cash… You can use Account only.';},90000);
  function message({source,data,origin}){
    if(source!==frame.contentWindow||origin!=='null')return;
    if(data?.phase==='loading' && Number.isInteger(data.percent))status.textContent='Opening Cash · '+Math.min(99,data.percent)+'%';
    if(data?.phase==='error'){clearTimeout(timeout);failure();}
    if(data?.phase!=='ready')return;
    clearTimeout(timeout);
    window.removeEventListener('message',message);
    status.textContent='100%';
    cover.style.opacity='0';
    setTimeout(()=>{
      cover.hidden=true;
      document.body.classList.remove('cash-loading');
      onReady();
    },matchMedia('(prefers-reduced-motion: reduce)').matches?0:450);
  }
  window.addEventListener('message',message);
  frame.src=frame.dataset.worldSrc;
}
