// Portable navigation for the standalone app headers and Exchange dialog.
class AppMenu extends HTMLElement {
 connectedCallback(){
  if(!this.shadowRoot)this.build();
  for(const type of ["pointerdown","focusin"])document.addEventListener(type,this.outside,true);
 }
 build(){
  const root=this.attachShadow({mode:'open'});
  root.innerHTML=`<style>
  :host{display:block;position:relative;width:fit-content;margin:auto;line-height:1}
  *{box-sizing:border-box}
  button,a{font:700 13px Inter,system-ui;color:white;background:black;cursor:pointer;text-decoration:none}
  button{border:2px solid #1bfd9c;border-radius:50%;width:clamp(46px,7dvh,60px);aspect-ratio:1;padding:3px;display:grid;place-items:center}
  img{width:100%;height:auto}
  nav{position:absolute;top:calc(100% + 6px);left:50%;transform:translateX(-50%);z-index:9999;background:black;border:1px solid #393939;padding:10px;border-radius:24px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:min(276px,88vw);max-height:68dvh;overflow:auto}
  [hidden]{display:none}
  a{display:grid;justify-items:center;gap:6px;padding:6px 0;border-radius:14px}
  span{display:grid;place-items:center;width:44px;height:44px;border:1px solid var(--tone);color:var(--tone);border-radius:50%;font-size:22px}
  :focus-visible{outline:2px solid white}a:hover span{background:var(--tone);color:black}
  @media(orientation:landscape) and (max-height:470px){button{width:42px}nav{grid-template-columns:repeat(6,1fr);width:min(430px,86vw);top:100%}}
  </style><button type="button" aria-label="1AGE menu" aria-expanded="false" aria-controls="links"><img alt="1AGE"></button>
  <nav id="links" aria-label="1AGE" hidden></nav>`;
  const button=root.querySelector('button'),nav=root.querySelector('nav');
  root.querySelector('img').src=new URL('./1age-logo.svg',import.meta.url);
  const main=[
   ['Home','⌂','https://1age.com/','#1bfd9c'],['Studio','Ⅲ','https://1agethe3rd.com/','#69baff'],
   ['Cash','$','https://1age.cash/','#1bfd9c'],['Plus','+','https://1age.plus/?src=home','#c5a2ff'],
   ['Social','◉',null,'#ffda69']
  ];
  const back=['Back','‹',null,'#fff'];
  function populate(items){
   nav.replaceChildren();
   for(const [label,icon,url,color] of items){
   const a=document.createElement('a'),mark=document.createElement('span');
   mark.textContent=icon;mark.setAttribute('aria-hidden','true');
   if(url)a.href=url;
   else{
    a.tabIndex=0;a.setAttribute('role','button');
    a.onclick=()=>{populate(label==='Back'?main:[back,['GitHub','GH','https://github.com/1AGEthe3rd/1age','#ffda69']]);nav.firstChild.focus();};
    a.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();a.click();}};
   }
   if(label==='Studio'){
    let timer,held=false;
    const expand=()=>{
     held=true;
     populate([back,['NNB','NNB','https://nonamebesuto.com/','#ff986b'],['NLC','NLC','https://northleftchef.com/','#69baff']]);
     nav.firstChild.focus();
    };
    a.title='Hold or press ↓ for studio links';
    a.onpointerdown=()=>{held=false;timer=setTimeout(expand,550);};
    a.onpointerup=a.onpointercancel=a.onpointerleave=()=>clearTimeout(timer);
    a.oncontextmenu=e=>e.preventDefault();
    a.onclick=e=>{if(held)e.preventDefault();};
    a.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();expand();}};
   }
   if(icon.length>1)mark.style.fontSize='13px';
   a.style.setProperty('--tone',color);a.append(mark,label);nav.append(a);
  }
  }
  const show=open=>{
   nav.hidden=!open;button.setAttribute('aria-expanded',String(open));
   if(open){
    populate(main);nav.style.marginLeft='0px';
    const r=nav.getBoundingClientRect();
    nav.style.marginLeft=(Math.max(6-r.left,0)+Math.min(innerWidth-6-r.right,0))+'px';
   }
  };
  button.onclick=()=>show(nav.hidden);
  button.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();show(true);nav.firstChild.focus();}};
  root.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&!nav.hidden){e.preventDefault();e.stopPropagation();show(false);button.focus();}
  });
  this.outside=e=>{if(!e.composedPath().includes(this))show(false);};
 }
 disconnectedCallback(){for(const type of ['pointerdown','focusin'])document.removeEventListener(type,this.outside,true);}
}
customElements.define('app-menu',AppMenu);
