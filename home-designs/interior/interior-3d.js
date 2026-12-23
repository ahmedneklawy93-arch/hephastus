/* ---------- style E interior: walls, doors, windows and furniture at true size (same data as the plan sheets) ---------- */
/*INTERIOR-DATA*//*END-INTERIOR-DATA*/
const intG=new THREE.Group();scene.add(intG);intG.visible=false;const intLabels=[];let IM=null;
function intMats(){if(IM)return IM;
  const tiles=(n,base,grout,jit,s)=>{const t=ctex(256,(g,S)=>{g.fillStyle=grout;g.fillRect(0,0,S,S);const q=S/n;
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){const v=((i*7+j*13)%5-2)*jit;g.fillStyle=base(v);g.fillRect(i*q+2,j*q+2,q-4,q-4)}});return std({map:t,roughness:.8})};
  const terra=tiles(4,v=>`rgb(${184+v},${100+v*.6},${58+v*.4})`,'#d8c6ab',6);terra.userData.s=1.2;
  const enc=std({roughness:.6,map:ctex(256,(g,S)=>{const q=S/4;for(let i=0;i<4;i++)for(let j=0;j<4;j++){const x=i*q,y=j*q;g.fillStyle='#efe8d8';g.fillRect(x,y,q,q);
    g.fillStyle='#2f5d8a';g.beginPath();g.moveTo(x+q/2,y+4);g.lineTo(x+q-4,y+q/2);g.lineTo(x+q/2,y+q-4);g.lineTo(x+4,y+q/2);g.closePath();g.fill();
    g.fillStyle='#c9952e';g.beginPath();g.arc(x+q/2,y+q/2,q*.16,0,7);g.fill();g.strokeStyle='#cdbf9f';g.lineWidth=2;g.strokeRect(x+1,y+1,q-2,q-2)}})});enc.userData.s=.8;
  const zel=M.zellige.clone();zel.userData.s=.8;const tim=M.timber.clone();tim.userData.s=1.2;
  const rug=std({roughness:1,map:ctex(128,(g,S)=>{g.fillStyle='#1f3a5a';g.fillRect(0,0,S,S);g.fillStyle='#8e2f23';g.fillRect(10,10,S-20,S-20);g.fillStyle='#d9b86a';
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){const cx=26+i*38,cy=26+j*38;g.beginPath();g.moveTo(cx,cy-12);g.lineTo(cx+12,cy);g.lineTo(cx,cy+12);g.lineTo(cx-12,cy);g.closePath();g.fill()}})});
  IM={wall:M.lime,terracotta:terra,encaustic:enc,zellige:zel,timber:tim,rug,
    wood:std({color:0x6b4226,roughness:.6}),fabric:std({color:0xd8ccb4,roughness:1}),cushion:std({color:0x2f5d8a,roughness:1}),linen:std({color:0xf1ece2,roughness:1}),
    cab:std({color:0x3b6470,roughness:.6}),top:std({color:0xe9e1d0,roughness:.4}),white:std({color:0xf5f4ef,roughness:.25}),black:std({color:0x1b1b1b,roughness:.4}),
    steel:M.steel,leaf:std({color:0x5a3a22,roughness:.7}),glass:M.glass,screen:M.poly,slab:std({color:0xd9d2c4,roughness:.9})};return IM}
function intBuild(){
  while(intG.children.length){const o=intG.children[0];intG.remove(o);o.traverse(c=>{if(c.geometry)c.geometry.dispose()})}
  for(const l of intLabels)l.el.remove();intLabels.length=0;const note=$('int-note');
  if(current!=='E'||!$('ly-int').checked){intG.visible=false;if(note)note.textContent='Style E only. Turning it on hides the roofs so you can look in from above.';return}
  const x0=optX(16),L=optX(35)-x0;
  if(Math.abs(L-17.96)>.06){intG.visible=false;if(note)note.textContent=`The interior is drawn for a 17.96 m house; with this annex length the house is ${L.toFixed(2)} m, so it is hidden.`;return}
  if(note)note.textContent='Rooms, doors and furniture at true size, matching the furnished plan.';
  const dx=x0-14.02;intG.position.x=dx;intG.visible=true;const I=intMats();
  const unit=label=>{const g=new THREE.Group();g.userData.label=label;intG.add(g);return g};
  const sh=unit('House walls and floors');
  box(sh,14.02,3,17.96,6,.02,I.slab,0,2);box(sh,14.02,9,3.78,6,.02,I.slab,0,2);
  for(const r of INT.rooms){const [a,b,c,d]=r.r,m=I[r.floor];box(sh,a,b,c-a,d-b,.03,m,.0,m.userData.s);
    const el=document.createElement('div');el.className='mlabel';el.textContent=`${r.no} ${r.name} · ${((c-a)*(d-b)).toFixed(1)} m²`;$('labels').appendChild(el);
    const v=new THREE.Vector3((a+c)/2+dx-30,.1,(b+d)/2-20);intLabels.push({a:v,b:v,el})}
  for(const [id,w] of Object.entries(INT.walls)){const [a,b,c,d,h]=w,hz=(c-a)>(d-b);
    const ops=INT.openings.filter(o=>o[0]===id).sort((p,q)=>p[1]-q[1]);let s=hz?a:b;const end=hz?c:d;
    const seg=(u0,u1,z0,z1)=>{if(u1-u0<.005||z1-z0<.005)return;hz?box(sh,u0,b,u1-u0,d-b,z1-z0,I.wall,z0,2):box(sh,a,u0,c-a,u1-u0,z1-z0,I.wall,z0,2)};
    for(const o of ops){const [,f,t,sill,head,type,hinge,side]=o;seg(s,f,0,h);if(sill>0)seg(f,t,0,sill);seg(f,t,head,h);s=t;
      const len=t-f,mid=hz?(b+d)/2:(a+c)/2;
      if(type==='win'){hz?box(sh,f,mid-.015,len,.03,head-sill,I.glass,sill):box(sh,mid-.015,f,.03,len,head-sill,I.glass,sill)}
      if(type==='door'){const face=side>0?(hz?d:c):(hz?b:a),u=hinge==='b'?t-.04:f;
        hz?box(sh,u,side>0?face:face-len,.04,len,head-.02,I.leaf):box(sh,side>0?face:face-len,u,len,.04,head-.02,I.leaf)}
      if(type==='french'){const face=side>0?(hz?d:c):(hz?b:a),lw=len/2;
        for(const u of[f,t-.05])hz?box(sh,u,side>0?face:face-lw,.05,lw,head-.02,I.glass):box(sh,side>0?face:face-lw,u,lw,.05,head-.02,I.glass)}}
    seg(s,end,0,h)}
  // zellige dados and splashbacks
  box(sh,29.44,3.25,2.29,.012,1.2,I.zellige,.03,.8);box(sh,31.718,3.25,.012,1.75,2.1,I.zellige,.03,.8);
  box(sh,14.27,7.06,.012,1.88,1.2,I.zellige,.03,.8);box(sh,14.27,8.928,1.47,.012,1.2,I.zellige,.03,.8);
  box(sh,14.27,9.06,.012,2.64,.55,I.zellige,.9,.8);box(sh,14.27,12.9,.012,.76,.55,I.zellige,.9,.8);box(sh,17.538,11.65,.012,1.8,.55,I.zellige,.9,.8);
  for(const f of INT.furniture){const [,name,x,y,w,d,h,kind,z0=0]=f,g=unit(`${name} · ${Math.round(w*100)} × ${Math.round(d*100)} × ${Math.round(h*100)} cm`),zb=.03+z0;
    const legs=(top)=>{for(const [lx,ly] of[[x+.03,y+.03],[x+w-.08,y+.03],[x+.03,y+d-.08],[x+w-.08,y+d-.08]])box(g,lx,ly,.05,.05,top,I.wood,zb)};
    if(kind==='wood'||kind==='black'||kind==='white'||kind==='steel')box(g,x,y,w,d,h,I[kind],zb);
    else if(kind==='cab')box(g,x,y,w,d,h,I.cab,zb);
    else if(kind==='counter'){box(g,x,y,w,d,h-.04,I.cab,zb);box(g,x,y,w,d,.04,I.top,zb+h-.04)}
    else if(kind==='rug')box(g,x,y,w,d,.01,I.rug,zb);
    else if(kind==='table'){box(g,x,y,w,d,.04,I.wood,zb+h-.04);legs(h-.04)}
    else if(kind.startsWith('chair')){box(g,x,y,w,d,.05,I.wood,zb+.42);legs(.42);const bx=kind==='chairE'?x:x+w-.05;box(g,bx,y,.05,d,h-.47,I.wood,zb+.47)}
    else if(kind==='sofaE'){box(g,x,y,w,d,.42,I.fabric,zb);box(g,x,y,.2,d,h-.42,I.fabric,zb+.42);box(g,x,y,w,.18,.2,I.fabric,zb+.42);box(g,x,y+d-.18,w,.18,.2,I.fabric,zb+.42);
      for(const cy of[y+.4,y+d-.85])box(g,x+.2,cy,.14,.45,.4,I.cushion,zb+.42)}
    else if(kind==='armS'||kind==='armN'){box(g,x,y,w,d,.42,I.fabric,zb);box(g,x,kind==='armS'?y:y+d-.18,w,.18,h-.42,I.fabric,zb+.42);box(g,x,y,.14,d,.2,I.fabric,zb+.42);box(g,x+w-.14,y,.14,d,.2,I.fabric,zb+.42)}
    else if(kind==='bed'){box(g,x,y+.05,w,d-.05,.3,I.wood,zb);box(g,x+.02,y+.07,w-.04,d-.09,.2,I.linen,zb+.3);box(g,x,y,w,.05,1.1,I.wood,zb);
      box(g,x+.06,y+d*.55,w-.12,d*.45-.04,.03,I.cushion,zb+.5);for(const px of w>1.3?[x+.12,x+w/2+.04]:[x+.15])box(g,px,y+.12,Math.min(.6,w/2-.16),.35,.12,I.linen,zb+.5)}
    else if(kind==='shower'){box(g,x,y,w,d,.03,I.top,zb);box(g,x,y,.02,1.0,2.0,I.screen,zb)}}
  applyDisplay();applyLayers()}
const intOn=()=>current==='E'&&$('ly-int').checked&&intG.visible;
function interiorView(kind){if(current!=='E')select('E',false);if(!$('ly-int').checked)$('ly-int').checked=true;intBuild();applyLayers();lastView=kind;
  const dx=intG.position.x,P=(x,y,z)=>new THREE.Vector3(x+dx-30,z,y-20),narrow=innerWidth<=760;
  const V={'in-cut':[P(23,narrow?24:21,narrow?19:14),P(23,8.5,0)],'in-living':[P(18.25,8.4,1.6),P(24.6,4.3,1.0)],'in-kitchen':[P(17.25,14.45,1.6),P(14.8,10.2,1.0)],
    'in-bed':[P(28.6,7.95,1.6),P(31.1,5.6,.7)],'in-bath':[P(29.6,4.75,1.6),P(31.6,3.5,1.0)]};
  document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===kind)));
  const [p,t]=V[kind]||V['in-cut'];tweenTo(p,t)}
$('ly-int').addEventListener('change',()=>{if($('ly-int').checked&&current!=='E'){select('E',false)}intBuild();applyLayers()});
