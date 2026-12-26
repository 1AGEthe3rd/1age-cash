const icon={
 Home:'M3 11l9-8 9 8v10H3z M9 21v-8h6v8',
 Cash:'M12 3v18 M16 7c-2-3-9-2-9 1 0 5 10 2 10 7 0 4-7 5-10 2',
 Plus:'M12 3v18M3 12h18',
 Social:'M7 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M22 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M14.5 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M7 7h10M6 9l5 7m7-7-5 7',
 Back:'M20 12H4m7-7-7 7 7 7'
};
const main=['Studio','Cash','Logo','Gold','Plus','Social'];
const urls={Gold:'https://1age.gold/',Home:'https://1age.com/',Studio:'https://1agethe3rd.com/',Cash:'https://1age.cash/',Plus:'https://1age.plus/?src=home',GitHub:'https://github.com/1AGEthe3rd/1age',NNB:'https://nonamebesuto.com/',NLC:'https://northleftchef.com/'};
class AppMenu extends HTMLElement {
 connectedCallback(){
  if(!this.shadowRoot)this.build();
  for(const type of ['pointerdown','focusin'])document.addEventListener(type,this.outside,true);
  window.addEventListener('resize',this.close);
  window.addEventListener('pagehide',this.close);
 }
 disconnectedCallback(){
  this.close();
  for(const type of ['pointerdown','focusin'])document.removeEventListener(type,this.outside,true);
  window.removeEventListener('resize',this.close);
  window.removeEventListener('pagehide',this.close);
 }
 build(){
  const root=this.attachShadow({mode:'open'});
  root.innerHTML=`<style>
  :host{--size:clamp(46px,7dvh,60px);display:block;position:relative;width:var(--size);height:var(--size);margin:auto;line-height:1}
  :host([open]){z-index:100}
  *{box-sizing:border-box}
  [hidden]{display:none!important}
  a,button{padding:0;border:0;display:grid;justify-items:center;gap:4px;cursor:pointer;color:white;background:none;text-decoration:none;font:750 11px/14px Inter,system-ui;letter-spacing:0;text-transform:none}
  .brand,span{width:var(--size);height:var(--size);display:grid;place-items:center;border:2px solid currentColor;border-radius:50%;background:black}
  .brand,.home{color:#1bfd9c}
  img{width:85%;height:85%;object-fit:contain}
  svg{width:58%;height:58%;stroke:currentColor;stroke-width:1.7;fill:none;stroke-linecap:round;stroke-linejoin:round}
  nav{--step:clamp(56px,19vw,80px);position:absolute;top:0;left:50%;transform:translateX(-50%);display:flex;align-items:start;width:calc(5 * var(--step));padding-inline:calc(2 * var(--step));overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;scroll-snap-type:x mandatory;touch-action:pan-x pinch-zoom;background:#000;user-select:none;-webkit-touch-callout:none}
  nav{height:calc(2 * var(--size) + 32px);background:linear-gradient(#000 calc(var(--size) + 31px),transparent 0);pointer-events:none}
  nav>*{pointer-events:auto}
  .slot{display:grid;justify-items:center;gap:8px}
  .home{background:black;border-radius:30px 30px 12px 12px;padding:2px 3px 4px;gap:2px}
  @media(prefers-reduced-motion:no-preference){.home{animation:drop .2s ease-out}@keyframes drop{from{opacity:0;transform:translateY(-18px)}}}
  nav::-webkit-scrollbar{display:none}
  nav>*{flex:0 0 var(--step);scroll-snap-align:center}

  nav.side{box-shadow:0 0 0 100vmax #000c;background:#000}
  nav.drag{scroll-snap-type:none}
  :focus-visible{outline:2px solid white;outline-offset:-3px;border-radius:14px}
  nav>*:hover span{border-color:#1bfd9c}
  @media(max-height:470px){:host{--size:42px}}
  @media(prefers-reduced-motion:no-preference){nav>*>span{animation:spread .24s ease-out} @keyframes spread{from{transform:translateX(var(--origin)) scale(.6);opacity:.15}}}
  nav .gold span{border-color:#dfbd75;background:#050505}
  nav .gold:active span{background:#dfbd75}
  nav .gold:active img{filter:brightness(0)}
  .studio-mark span,.gold span{position:relative;overflow:hidden}
  .studio-mark img,.gold img{position:absolute;inset:0;margin:auto;width:100%;height:100%;transform:scale(1.13)}
  .studio-mark img{transform:scale(1.38)}
  </style><button type="button" class="brand" aria-label="1AGE menu" aria-expanded="false" aria-controls="links"><img alt=""></button><nav id="links" aria-label="1AGE" hidden></nav>`;
  const brand=root.querySelector('.brand'),nav=root.querySelector('nav');
  brand.firstChild.src=new URL('./1age-logo.svg',import.meta.url);
  let timer,drag,blocked=false;
  const cancel=()=>clearTimeout(timer);
  this.close=()=>{
   cancel();drag=null;nav.classList.remove('drag');
   if(brand.parentNode!==root)root.insertBefore(brand,nav);nav.hidden=true;brand.setAttribute('aria-expanded','false');this.removeAttribute('open');
  };
  const show=(items,focus=true)=>{
   cancel();
   this.setAttribute('open','');
   brand.setAttribute('aria-expanded','true');
   nav.hidden=false;nav.replaceChildren();
   const r=this.getBoundingClientRect(),half=nav.clientWidth/2;
   const x=r.left+r.width/2;
   const side=x<half-1;
   nav.classList.toggle('side',side);
   if(side)items=['Logo',...items.filter(name=>name!=='Logo')];
   for(const name of items){
    if(name==='Logo'){
     const slot=document.createElement('div');
     slot.className='slot';
     const home=document.createElement('a');
     home.className='home';home.href=urls.Home;
     home.innerHTML='<span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="'+icon.Home+'"/></svg></span>Home';
     slot.append(brand,home);nav.append(slot);
     continue;
    }
    const node=document.createElement(urls[name]?'a':'button');
    if(urls[name])node.href=urls[name];
    node.style.setProperty('--origin','calc('+ (items.indexOf('Logo')-items.indexOf(name)) +' * var(--step))');

    const circle=document.createElement('span');
    circle.setAttribute('aria-hidden','true');
    if(icon[name])circle.innerHTML='<svg viewBox="0 0 24 24"><path d="'+icon[name]+'"/></svg>';
    else if(name==='Gold'){
     node.className='gold';
     node.setAttribute('aria-label','1AGE Gold');
     const img=new Image();img.alt='';img.src=new URL('./1ag.svg',import.meta.url);
     circle.append(img);
    }
    else if(name==='Studio'){
     node.className='studio-mark';
     const img=new Image();img.alt='';img.src='https://1agethe3rd.com/assets/1agethe3rd-logo.png';
     img.onerror=()=>circle.textContent='III';circle.append(img);
     node.title='Hold or press ↓ for studio links';
     const studio=()=>show(['Back','NNB','Logo','NLC']);
     node.onpointerdown=()=>{timer=setTimeout(()=>{blocked=true;studio();},550);};
     node.onpointerleave=cancel;
     node.oncontextmenu=e=>e.preventDefault();
     node.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();studio();}};
    }else circle.textContent=name==='GitHub'?'GH':name;
    if(name==='Social')node.onclick=()=>show(['Back','Logo','GitHub']);
    if(name==='Back')node.onclick=()=>show(main);
    node.append(circle,name);nav.append(node);
   }
   const center=nav.querySelector('.slot');
   const step=center.getBoundingClientRect().width;
   nav.style.marginLeft=(side?half-step/2:Math.min(innerWidth-half,x)-x)+'px';
   nav.scrollLeft=(side?2:items.indexOf('Logo'))*step;

   if(focus)brand.focus({preventScroll:true});
  };
  brand.onclick=()=>{if(nav.hidden)show(main);else{this.close();brand.focus({preventScroll:true});}};
  brand.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();if(nav.hidden)show(main);nav.querySelector('.home').focus();}};
  root.addEventListener("keydown",e=>{
   if(nav.hidden)return;
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();this.close();brand.focus();return;}
   const i=[...nav.children].indexOf(root.activeElement.closest('nav>*'));
   const next={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:nav.children.length-1}[e.key];
   if(next!==undefined){e.preventDefault();const target=nav.children[next];if(target)(target===brand.parentNode?brand:target).focus();}
  });
  nav.ondragstart=e=>e.preventDefault();
  nav.onpointerdown=e=>{blocked=false;drag={x:e.clientX,left:nav.scrollLeft};};
  nav.onpointermove=e=>{
   if(!drag)return;
   const dx=e.clientX-drag.x;
   if(Math.abs(dx)>7){cancel();blocked=true;}
   if(blocked&&e.pointerType==='mouse'){
    nav.setPointerCapture(e.pointerId);nav.classList.add('drag');nav.scrollLeft=drag.left-dx;
   }
  };
  nav.onpointerup=nav.onpointercancel=nav.onlostpointercapture=()=>{cancel();drag=null;nav.classList.remove('drag');};
  nav.addEventListener('click',e=>{if(blocked&&e.detail){e.preventDefault();e.stopImmediatePropagation();}},true);
  this.outside=e=>{if(!e.composedPath().includes(this))this.close();};
 }
}
customElements.define('app-menu',AppMenu);
