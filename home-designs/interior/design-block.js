/* ---------- interior design: per-room notes, furniture sizes and clearance checks ---------- */
// each check: [label, measured m, rule text, status]; measured values come from the furnished plan (INT)
const DESIGN={
 '01':{idea:'A cool, shaded arrival: handmade terracotta floor, white lime walls, a pierced brass lantern overhead and a carved timber bench. The coat cupboard keeps the hall clear.',
  checks:[['Opening from the glazed link',2.00,'clear width','good'],['Arch into the living room',1.40,'clear width','good']]},
 '02':{idea:'Zellige to 1.2 m with lime plaster above, a small basin and a mirror in a plaster niche.',
  checks:[['Space in front of the WC',.88,'at least 0.6 m','good'],['WC centre to side wall',.40,'at least 0.4 m','good']]},
 '03':{idea:'Kept open: it links hall, kitchen and dining, so food goes from the kitchen to the table in a few steps.',checks:[['Passage width',1.69,'at least 0.9 m','good']]},
 '04':{idea:'Painted timber cupboards in deep teal, a pale stone worktop, a zellige splashback and encaustic cement tiles on the floor. The side door opens onto the arcade for meals outside.',
  checks:[['Aisle between the two runs',2.08,'at least 1.07 m (1.22 m for two cooks)','good'],['Sink to hob',1.90,'1.2–2.7 m per leg, front-centre to front-centre','good'],['Hob to fridge',2.24,'1.2–2.7 m per leg','good'],['Fridge to sink',2.24,'1.2–2.7 m per leg','good'],['Work triangle, total',6.38,'at most 7.9 m','good'],['Wall cupboards above the worktop',.55,'0.5–0.6 m','good']]},
 '05':{idea:'One long room: dining by the garden door, lounge facing the media wall. Terracotta floor, decorative timber ceiling beams, a red-and-indigo rug, linen upholstery with indigo cushions.',
  checks:[['Behind the west dining chairs',1.15,'at least 0.9 m to walk behind','good'],['Table edge to sofa back',1.60,'at least 0.9 m','good'],['Sofa to coffee table',.40,'0.4–0.45 m','good'],['Sofa to 55" TV',2.43,'2.1–3.5 m (1.5–2.5 × the 1.40 m diagonal)','good']]},
 '06':{idea:'A linen cupboard and a small high window. Terracotta continues from the living room.',checks:[['Corridor at the cupboard',1.15,'at least 0.9 m','good'],['Corridor elsewhere',1.75,'at least 0.9 m','good']]},
 '07':{idea:'Zellige to 1.2 m and full height in the walk-in shower, a lime-plaster (tadelakt-style) finish above, a small basin with a brass tap.',
  checks:[['Space in front of the WC',.70,'at least 0.6 m','good'],['WC centre to the shower screen',.48,'at least 0.4 m','good'],['Shower',.90,'at least 0.9 × 0.9 m (this one is 0.90 × 1.75)','good'],['Gap into the shower',.75,'at least 0.6 m','good']]},
 '08':{idea:'A guest or child room. A 120 cm bed is the largest that still leaves room for a desk and a wardrobe here; two 90 cm singles would not fit with both.',
  checks:[['Bed foot to wardrobe',.98,'at least 0.9 m','good'],['Beside the bed (door side)',1.48,'at least 0.6 m','good']]},
 '09':{idea:'Timber floor, a carved headboard, a 150 cm wardrobe on the blank wall and a high window towards the neighbour for privacy.',
  checks:[['Bed foot to wardrobe',.98,'at least 0.9 m','good'],['Beside the bed, door side',1.23,'at least 0.6 m','good'],['Beside the bed, east side',.58,'at least 0.6 m. A 150 cm bed would give 0.68 m','warn']]}};
const FLOORS={terracotta:'Handmade terracotta, 30 × 30 cm',zellige:'Zellige, 10 × 10 cm',encaustic:'Encaustic cement tile, 20 × 20 cm',timber:'Timber boards'};
function roomDetail(no){const r=ROOMS.find(q=>q.no===no),D=DESIGN[no];
  const items=INT.furniture.filter(f=>f[0]===no);const seen={};const rows=[];
  for(const f of items){const [,name,,,w,d,h,,z0]=f;const key=name+w+d+h;if(seen[key]){seen[key].n++;continue}seen[key]={name,w,d,h,z0,n:1};rows.push(seen[key])}
  const pill=k=>`<span class="pill ${k}">${k==='good'?'OK':'Tight'}</span>`;
  $('int-room').innerHTML=`<div class="int-head"><span class="tag">${r.no}</span> <b>${r.name}</b> <span class="mono muted">clear ${r.size} m · ${f1(r.area)} m² · ${FLOORS[r.floor]}</span></div>
   <p class="note" style="margin:6px 0 10px">${D.idea}</p>
   ${rows.length?`<table class="int-t"><thead><tr><th>Furniture</th><th class="n">W × D × H cm</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${x.n>1?x.n+' × ':''}${x.name}${x.z0?` <span class="muted">(fixed at ${f1(x.z0)} m)</span>`:''}</td><td class="n">${Math.round(x.w*100)} × ${Math.round(x.d*100)}${x.h>.02?' × '+Math.round(x.h*100):''}</td></tr>`).join('')}</tbody></table>`:''}
   <table class="int-t" style="margin-top:10px"><thead><tr><th>Check</th><th class="n">Measured</th><th>Rule</th><th></th></tr></thead><tbody>${D.checks.map(([l,v,rule,k])=>`<tr><td>${l}</td><td class="n">${v.toFixed(2)} m</td><td class="muted">${rule}</td><td>${pill(k)}</td></tr>`).join('')}</tbody></table>`;
  document.querySelectorAll('#int-rooms button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.no===no)))}
$('int-rooms').innerHTML=ROOMS.map(r=>`<button data-no="${r.no}" aria-pressed="false">${r.no} ${r.name}</button>`).join('');
$('int-rooms').addEventListener('click',e=>{const b=e.target.closest('button');if(b)select(b.dataset.no)});
