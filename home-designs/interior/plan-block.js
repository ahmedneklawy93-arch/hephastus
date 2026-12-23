/* ---------- A-102 furnished floor plan (walls, doors and furniture from INT, true size) ---------- */
{const s=$('plan');defs(s,'p');
  el(s,'rect',{x:TERRACE.x0,y:TERRACE.y0,width:TERRACE.x1-TERRACE.x0,height:TERRACE.y1-TERRACE.y0,fill:'url(#p-tile)'});
  el(s,'rect',{x:POOL.x0+.5,y:POOL.y0+.5,width:POOL.x1-POOL.x0-1,height:POOL.y1-POOL.y0-1,fill:'var(--water)',stroke:'var(--ink2)','stroke-width':.04});
  el(s,'rect',{x:POOL.x0,y:POOL.y0,width:POOL.x1-POOL.x0,height:POOL.y1-POOL.y0,fill:'none',stroke:'var(--ink2)','stroke-width':.04});
  el(s,'text',{x:24.9,y:15.6,'font-size':.4,'text-anchor':'middle'},`POOL ${(POOL.x1-POOL.x0-1).toFixed(2)} × ${(POOL.y1-POOL.y0-1).toFixed(2)}`);
  el(s,'rect',{x:14.97,y:16.5,width:1.89,height:2,fill:'var(--s3)','fill-opacity':.35,stroke:'var(--ink2)','stroke-width':.04});
  el(s,'rect',{x:LOGGIA.x0,y:LOGGIA.y0,width:LOGGIA.x1-LOGGIA.x0,height:LOGGIA.y1-LOGGIA.y0,fill:'url(#p-hatch)'});
  el(s,'text',{x:24.9,y:10.35,'font-size':.34,'text-anchor':'middle'},`ARCADE (OUTDOOR) · ${f1(A.loggia)} m²`);
  const step=(LOGGIA.x1-LOGGIA.x0)/6;for(let i=0;i<=6;i++){const x=LOGGIA.x0+i*step;el(s,'rect',{x:x-(i===0?0:i===6?.4:.2),y:10.82,width:.4,height:.35,fill:'var(--poche)'})}
  el(s,'rect',{x:ANNEX.x0,y:ANNEX.y0,width:10,height:8,fill:'url(#p-hatch)',stroke:'var(--poche)','stroke-width':.3});
  el(s,'text',{x:10.6,y:8.3,'font-size':.34,'text-anchor':'end','font-weight':600},'EXISTING');el(s,'text',{x:10.6,y:8.75,'font-size':.3,'text-anchor':'end'},'10 × 8 m · kept');
  el(s,'rect',{x:LINK.x0,y:LINK.y0,width:LINK.x1-LINK.x0,height:LINK.y1-LINK.y0,fill:'var(--glass)','fill-opacity':.5});
  for(const y of[LINK.y0,LINK.y1])el(s,'line',{x1:LINK.x0,y1:y,x2:LINK.x1,y2:y,stroke:'var(--accent)','stroke-width':.08});
  el(s,'text',{x:12.5,y:5.6,'font-size':.3,'text-anchor':'middle'},'LINK');
  el(s,'path',{d:'M11.9 6.75v.55M13.1 6.75v.55',stroke:'var(--ink2)','stroke-width':.03});el(s,'text',{x:12.5,y:7.7,'font-size':.24,'text-anchor':'middle',fill:'var(--ink2)'},'front door');
  // rooms, clickable
  const roomEls={};
  for(const r of ROOMS){const [a,b,c,d]=r.r;const g=el(s,'g',{class:'room',tabindex:0,role:'button','aria-label':`${r.no} ${r.name}, ${r.size} metres, ${f1(r.area)} square metres`});
    roomEls[r.no]=el(g,'rect',{x:a,y:b,width:c-a,height:d-b,fill:'var(--white)'});
    const pick=()=>select(r.no,true);g.addEventListener('click',pick);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick()}});
    g.addEventListener('pointermove',e=>showTip(e,`${r.no} ${r.name} · clear ${r.size} m · ${f1(r.area)} m²`));g.addEventListener('pointerleave',hideTip)}
  // furniture
  const FILL={wood:'var(--hair)',table:'var(--hair)',counter:'var(--pave)',cab:'none',white:'var(--sheet)',steel:'var(--hair)',black:'var(--ink2)',rug:'none',bed:'var(--sheet)',shower:'var(--glass)'};
  for(const f of INT.furniture){const [no,name,x,y,w,d,h,kind,z0=0]=f;const k=kind.replace(/[EWNS]$/,'').replace('chair','table').replace('sofa','wood').replace('arm','wood');
    const g=el(s,'g',{'pointer-events':'visibleFill'});
    const dash=(kind==='cab'||kind==='rug')?{'stroke-dasharray':kind==='rug'?'.12 .08':'.06 .05'}:{};
    el(g,'rect',Object.assign({x,y,width:w,height:d,rx:kind==='sofaE'||kind.startsWith('arm')?.06:0,fill:FILL[k]||'var(--hair)',stroke:'var(--ink2)','stroke-width':kind==='rug'?.02:.025},dash));
    if(kind==='bed'){el(g,'rect',{x:x+.08,y:y+.12,width:w-.16,height:.35,fill:'none',stroke:'var(--ink2)','stroke-width':.02});el(g,'line',{x1:x,y1:y+.6,x2:x+w,y2:y+.6,stroke:'var(--ink2)','stroke-width':.02})}
    if(kind==='sofaE'){el(g,'rect',{x:x+.2,y:y+.18,width:w-.2,height:d-.36,fill:'none',stroke:'var(--ink2)','stroke-width':.02})}
    if(kind==='white'&&name==='WC')el(g,'ellipse',{cx:x+w/2,cy:y+d*.62,rx:w*.42,ry:d*.3,fill:'none',stroke:'var(--ink2)','stroke-width':.02});
    if(kind==='shower')el(g,'line',{x1:x,y1:y,x2:x,y2:y+1,stroke:'var(--accent)','stroke-width':.05});
    if(kind==='steel'&&name==='Sink')el(g,'rect',{x:x+.05,y:y+.06,width:w-.1,height:d-.12,rx:.05,fill:'none',stroke:'var(--ink2)','stroke-width':.02});
    if(kind==='black'&&name==='Hob')for(const [cx,cy] of[[.13,.15],[.37,.15],[.13,.45],[.37,.45]])el(g,'circle',{cx:x+cx,cy:y+cy,r:.08,fill:'none',stroke:'var(--sheet)','stroke-width':.02});
    const size=`${Math.round(w*100)} × ${Math.round(d*100)}${h>.02?' × '+Math.round(h*100):''} cm`;
    g.addEventListener('pointermove',e=>showTip(e,`${name} · ${size}${z0?' · mounted at '+f1(z0)+' m':''}`));g.addEventListener('pointerleave',hideTip)}
  // walls (poche) then openings cut into them
  for(const [id,w] of Object.entries(INT.walls)){const [a,b,c,d]=w;el(s,'rect',{x:a,y:b,width:c-a,height:d-b,fill:'var(--poche)','pointer-events':'none'})}
  for(const o of INT.openings){const [id,f,t,sill,head,type,hinge,side]=o,w=INT.walls[id],[a,b,c,d]=w,hz=(c-a)>(d-b),L=t-f;
    el(s,'rect',hz?{x:f,y:b-.005,width:L,height:d-b+.01,fill:'var(--white)','pointer-events':'none'}:{x:a-.005,y:f,width:c-a+.01,height:L,fill:'var(--white)','pointer-events':'none'});
    const ln=(x1,y1,x2,y2,st,sw)=>el(s,'line',{x1,y1,x2,y2,stroke:st,'stroke-width':sw,'pointer-events':'none'});
    if(type==='win'||type==='glazed'){const m=hz?(b+d)/2:(a+c)/2,q=hz?(d-b)/4:(c-a)/4;
      for(const off of[-q,q])hz?ln(f,m+off,t,m+off,'var(--accent)',.03):ln(m+off,f,m+off,t,'var(--accent)',.03);
      if(type==='glazed')hz?ln(f,m,t,m,'var(--accent)',.03):ln(m,f,m,t,'var(--accent)',.03)}
    const leaf=(hx,hy,len,ang0,ang1)=>{const p=(an)=>[hx+len*Math.cos(an),hy+len*Math.sin(an)];const [ex,ey]=p(ang1),[sx,sy]=p(ang0);
      ln(hx,hy,ex,ey,'var(--ink)',.04);const sweep=((ang1-ang0+2*Math.PI)%(2*Math.PI))<Math.PI?0:1;
      el(s,'path',{d:`M${sx} ${sy}A${len} ${len} 0 0 ${sweep?0:1} ${ex} ${ey}`,fill:'none',stroke:'var(--ink2)','stroke-width':.02,'stroke-dasharray':'.08 .06','pointer-events':'none'})};
    if(type==='door'||type==='french'){const face=side>0?(hz?d:c):(hz?b:a);
      const one=(hEnd,len)=>{const hx=hz?(hEnd==='a'?f:t):face,hy=hz?face:(hEnd==='a'?f:t);
        const along=hz?(hEnd==='a'?0:Math.PI):(hEnd==='a'?Math.PI/2:-Math.PI/2),out=hz?(side>0?Math.PI/2:-Math.PI/2):(side>0?0:Math.PI);leaf(hx,hy,len,along,out)};
      if(type==='door')one(hinge,L);else{one('a',L/2);one('b',L/2)}}}
  // room labels
  const LP={'01':[15.9,6.35,3],'02':[15.0,8.15,1.3],'03':[16.7,8.0,1.5],'04':[15.9,12.9,1.9],'05':[22.05,8.05,2.1],'06':[26.5,4.55,1.3],'07':[30.45,4.28,1.1],'08':[26.35,8.05,1.6],'09':[28.92,7.1,1.1]};
  for(const r of ROOMS){const [cx,cy,lw]=LP[r.no],nm=r.name.toUpperCase(),fs=Math.min(.24,lw/(nm.length*.6));
    el(s,'text',{x:cx,y:cy-fs*1.2,'font-size':.22,'text-anchor':'middle','font-weight':600,fill:'var(--accent)','pointer-events':'none'},r.no);
    el(s,'text',{x:cx,y:cy,'font-size':fs,'text-anchor':'middle','font-weight':600,'pointer-events':'none'},nm);
    el(s,'text',{x:cx,y:cy+.28,'font-size':.2,'text-anchor':'middle',fill:'var(--ink2)','pointer-events':'none'},`${r.size} · ${f1(r.area)} m²`)}
  // tank clash overlay
  el(s,'rect',{x:TANK.x0,y:TANK.y0,width:2.4,height:2.4,fill:'var(--crit)','fill-opacity':.08,stroke:'var(--crit)','stroke-width':.06,'stroke-dasharray':'.2 .12','pointer-events':'none'});
  // dimensions: outside, then clear room widths
  dimH(s,14.02,31.98,3,'17.96 outside',-1.45);
  for(const [x0,x1] of[[14.27,17.55],[17.8,25.4],[25.52,29.32],[29.44,31.73]])dimH(s,x0,x1,3,(x1-x0).toFixed(2),-.6);
  dimV(s,3,9,31.98,'6.00',1.0);dimV(s,3.25,8.75,31.98,'5.50 clear',.5);dimV(s,9.06,14.75,14.02,'5.69',-.55);dimV(s,9,15,14.02,'6.00',-1.15);
  north(s,33.0,14.3,.55);scalebar(s,10.2,15.7,3,1,.15);
  window.__rooms=roomEls;
}
