// overlap checks: furniture vs walls, furniture vs door swings, furniture inside its room
const fs=require('fs');eval(fs.readFileSync(__dirname+'/interior-data.js','utf8').replace('const INT','global.INT'));
const ov=(a,b)=>a[0]<b[2]-1e-6&&b[0]<a[2]-1e-6&&a[1]<b[3]-1e-6&&b[1]<a[3]-1e-6;
const R=f=>[f[2],f[3],f[2]+f[4],f[3]+f[5]];
const swings=[];for(const o of INT.openings){if(o[5]!=='door')continue;const w=INT.walls[o[0]],horiz=(w[2]-w[0])>(w[3]-w[1]),L=o[2]-o[1],s=o[7];
 if(horiz){const y=s>0?w[3]:w[1];swings.push([o[1],s>0?y:y-L,o[2],s>0?y+L:y,o.join()])}else{const x=s>0?w[2]:w[0];swings.push([s>0?x:x-L,o[1],s>0?x+L:x,o[2],o.join()])}}
let bad=0;for(const f of INT.furniture){if(f[8]>1)continue;const r=R(f);
 for(const [id,w] of Object.entries(INT.walls))if(ov(r,w)){console.log('WALL',f[1],id);bad++}
 for(const s of swings)if(ov(r,s)){console.log('SWING',f[1],s[4]);bad++}
 const room=INT.rooms.find(q=>q.no===f[0]).r;if(r[0]<room[0]-1e-6||r[1]<room[1]-1e-6||r[2]>room[2]+1e-6||r[3]>room[3]+1e-6){console.log('OUTSIDE',f[1]);bad++}}
for(const q of INT.rooms){const [a,b,c,d]=q.r;console.log(q.no,q.name,(c-a).toFixed(2)+' x '+(d-b).toFixed(2),((c-a)*(d-b)).toFixed(2))}
console.log('total',INT.rooms.reduce((s,q)=>s+(q.r[2]-q.r[0])*(q.r[3]-q.r[1]),0).toFixed(2),'problems',bad);
