const assert=require('node:assert/strict')
const A=require('./arena'), B=require('./bases')

for(const y of [0,2240]){
 const w=A.create(true,0),b=A.addBoss(w)
 const pl={x:50,y,r:800,id:1,team:0,bases:[],margin:180}
 for(let i=0;i<6;i++){
   const u={x:pl.x,y,hp:20000,id:-1-i}
   A.advance(u,pl.r,i*Math.PI/3)
   pl.bases.push(u)
 }
 w.defenses=B;w.planets=[pl]
 A.deployBoss(w,b)
 const origin=A.relative(pl,b)
 assert(Math.abs(origin.d-1150)<.01)
 let covered=0,travel=0,prev=origin.a
 for(let i=0;i<600;i++){
   A.step(w,1/30)
   const r=A.relative(pl,b)
   travel+=Math.atan2(Math.sin(r.a-prev),Math.cos(r.a-prev))
   prev=r.a
   if(pl.bases.some(u=>A.relative(u,b).d<850&&
     Math.cos(A.relative(u,b).a-A.relative(u,pl).a)<=0))covered++
 }
 assert(covered>540,'remain within base range and horizon')
 assert(Math.abs(travel)>2*Math.PI,'complete at least one circuit')
 assert.equal(b.hp,15000)
 // Recover after a diversion, even with a distant pilot to chase.
 const out=A.relative(b,pl).a+Math.PI
 A.advance(b,1100,out)
 A.join(w,'bait',1)
 const p=w.planes.find(q=>q!==b)
 Object.assign(p,{x:b.x,y:b.y})
 A.advance(p,1100,A.relative(b,pl).a+Math.PI)
 A.step(w,8)
 assert(A.relative(pl,b).d<pl.r+650)
 pl.bases.forEach(u=>u.hp=0)
 assert.equal(B.home(w,b),null)
 A.step(w,1)
 assert(Number.isFinite(b.speed))
}
