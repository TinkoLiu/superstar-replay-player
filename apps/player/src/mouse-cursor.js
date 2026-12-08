'use strict';
const MouseCursor=(()=>{
  function createState(){return {index:0,alpha:1,next:0,particles:[],previous:null,lastSpawn:-Infinity};}
  function step(s,x,y,now,random=Math.random){
    s.alpha=Math.max(0,s.alpha-.009);s.next=Math.min(1,s.next+.010);
    if(s.alpha===0&&s.next===1){s.index=(s.index+1)%8;s.alpha=1;s.next=0;}
    s.particles=s.particles.filter(p=>now-p.born<800);
    if(x<0||y<0)return;
    const old=s.previous;s.previous={x,y};if(!old)return;
    const moved=x!==old.x||y!==old.y;
    if((!moved&&!s.particles.length)||now-s.lastSpawn<=64||s.particles.length>=15)return;
    const dx=moved?old.x-x:24,dy=moved?old.y-y:25;
    const angle=Math.atan2(dy,dx)+(Math.floor(random()*60)+1)*Math.PI/180*(random()<.5?-1:1);
    const radius=Math.floor(random()*30)+1,scale=.5+Math.floor(random()*501)/1000;
    s.particles.push({x:x+24+radius*Math.cos(angle),y:y+25+radius*Math.sin(angle),scale,born:now});s.lastSpawn=now;
  }
  async function loadAssets(assetPath=file=>`assets/${file}`){
    const load=file=>new Promise((resolve,reject)=>{const src=assetPath(`mouse/${file}.png`),image=new Image();image.onload=()=>{try{resolve(src.endsWith('.svg')?HudAssets.rasterize(image):image);}catch(error){reject(error);}};image.onerror=()=>reject(new Error(`鼠标素材加载失败：${file}`));image.src=src;});
    const [arrows,tail]=await Promise.all([Promise.all(Array.from({length:8},(_,i)=>load(`cursor-${i}`))),load('cursortail')]);
    return {arrows,tail};
  }
  async function mount(){
    let arrows,tail;try{({arrows,tail}=await loadAssets());}catch{return;}
    const canvas=document.createElement('canvas'),trail=document.createElement('canvas');
    canvas.className='mouse-cursor';trail.className='mouse-cursor mouse-tail';
    for(const layer of [trail,canvas])layer.setAttribute('aria-hidden','true');
    document.body.append(trail,canvas);
    const c=canvas.getContext('2d'),t=trail.getContext('2d');if(!c||!t){canvas.remove();trail.remove();return;}
    const reduced=matchMedia('(prefers-reduced-motion: reduce)'),fine=matchMedia('(any-pointer: fine)');
    let state=createState(),position=null,frame=0;
    function hide(){cancelAnimationFrame(frame);frame=0;position=null;state=createState();canvas.hidden=true;trail.hidden=true;document.documentElement.classList.remove('custom-mouse');}
    function draw(now){
      frame=0;if(!position)return;
      const dpr=devicePixelRatio||1,w=innerWidth,h=innerHeight;
      for(const [layer,context] of [[trail,t],[canvas,c]]){
        if(layer.width!==Math.round(w*dpr)||layer.height!==Math.round(h*dpr)){layer.width=Math.round(w*dpr);layer.height=Math.round(h*dpr);}
        context.setTransform(dpr,0,0,dpr,0,0);context.clearRect(0,0,w,h);
      }
      if(!reduced.matches)step(state,position.x,position.y,now);
      c.save();
      t.save();t.globalCompositeOperation='lighter';
      if(!reduced.matches)for(const p of state.particles){t.globalAlpha=Math.max(0,1-(now-p.born)*.00125);t.drawImage(tail,p.x,p.y,17*p.scale,17*p.scale);}
      t.restore();
      c.globalCompositeOperation='source-over';c.globalAlpha=reduced.matches?1:state.alpha;
      const index=reduced.matches?0:state.index;c.drawImage(arrows[index],position.x,position.y,32,32);
      if(!reduced.matches){c.globalAlpha=state.next;c.drawImage(arrows[(index+1)%8],position.x,position.y,32,32);}
      c.restore();if(!reduced.matches)frame=requestAnimationFrame(draw);
    }
    document.addEventListener('pointermove',e=>{
      if(e.pointerType!=='mouse'||!fine.matches){hide();return;}
      position={x:e.clientX-4,y:e.clientY-4};canvas.hidden=false;trail.hidden=false;document.documentElement.classList.add('custom-mouse');
      if(!frame)frame=requestAnimationFrame(draw);
    });
    document.addEventListener('pointerout',e=>{if(!e.relatedTarget)hide();});
    window.addEventListener('blur',hide);document.addEventListener('visibilitychange',()=>{if(document.hidden)hide();});
    reduced.addEventListener('change',hide);fine.addEventListener('change',hide);hide();
    return {setAssets(assets){({arrows,tail}=assets);if(position&&!frame)frame=requestAnimationFrame(draw);}};
  }
  return {createState,step,loadAssets,mount};
})();
