const assert=require('node:assert/strict'),A=require('./arena'),B=require('./bases'),T=require('./terrain')
function setup(){
 const w=A.create(false,0)
 A.join(w,'one',0);A.join(w,'two',0)
 const [p,q]=w.planes
 Object.assign(p,{x:300,y:0,a:0})
 Object.assign(q,{x:900,y:0,a:0})
 return [w,p,q]
}
for(const offset of [-16,-60,0]){
 const [w,p,q]=setup()
 const m={id:99,owner:q.id,x:p.x+offset,y:-15,a:Math.PI/2,kind:'straight',age:0,speed:900}
 w.missiles.push(m)
 A.step(w,1/30)
 assert.equal(p.hp,offset===0?1000:1500)
 assert.equal(w.missiles.length,offset===0?0:1)
}
{
 const [w,p,q]=setup()
 Object.assign(q,{x:p.x+24})
 A.input(w,p.id,{field:true})
 A.step(w,.01);assert(p.dead&&q.dead)
 assert.equal(A.snapshot(w).planes[0].deaths,1)
 Object.assign(p,{nextLaunch:80,ready:70,missileId:15})
 w.missiles.push({id:15,owner:p.id,x:3000,y:0,a:0,kind:'straight',age:0,speed:900})
 A.input(w,p.id,{})
 w.time=p.respawnAt
 A.step(w,.01)
 assert.equal(w.missiles.length,0)
 const s=A.snapshot(w).planes[0]
 assert.equal(s.deaths,1);assert.equal(s.cooldown,0);assert.equal(s.recovery,0)
 assert(s.grace>1.9);assert.equal(p.missileId,null)
 A.step(w,2);A.input(w,p.id,{field:true,fire:true});A.step(w,.01)
 assert(p.missileId&&p.until>w.time)
}
{
 const [w,p,q]=setup()
 const pl={x:1000,y:0,r:150,bases:[{id:-1,x:850,y:0,hp:20000,nextFire:0}]}
 T.init(pl);w.planets=[pl];w.defenses=B;q.x=2100
 B.tick(w,.01)
 assert.equal(w.missiles.length,2)
 const [a,b]=w.missiles
 assert(A.relative(a,b).d>41)
 A.step(w,.14);assert.equal(w.missiles.length,2)
 assert(A.relative(a,b).d>25)
 for(const m of w.missiles)Object.assign(m,{x:600,y:m===a?-13:13,a:m===a?Math.PI/2:-Math.PI/2,kind:'straight',aim:null})
 A.step(w,1/30);assert.equal(w.missiles.length,0);assert.equal(w.explosions.length,2)
}
console.log('Hull versus trail, respawn reset and twin gun collision OK')

{
 const [w,p,q]=setup()
 p.bot=true;p.missileId=17
 q.a=0;q.vx=100
 w.missiles.push({id:17,owner:p.id,x:q.x-50,y:q.y,a:Math.PI,kind:'homing',speed:555,age:.5})
 A.step(w,.01)
 assert.equal(q.hp,1500)
 assert.equal(w.missiles.length,1,'no bot proximity detonation in trail')
}
{
 const [w,p,q]=setup()
 // Sweep across a wing through the longitude seam in one frame.
 q.x=2*Math.PI*A.R-1
 w.missiles.push({id:18,owner:p.id,x:q.x-6,y:-15,a:Math.PI/2,kind:'straight',speed:900,age:.5})
 A.step(w,1/30)
 assert.equal(q.hp,1000)
}
for(const y of [0,-Math.PI*A.R/2,Math.PI*A.R/2]){
 const base={x:1,y},planet={x:600,y:0}
 for(const [i,t] of require('./match').tubes(base,planet,A).entries()){
   const back=A.relative(t,base).a
   const expected=back+Math.PI-(i?1:-1)*Math.atan2(21,15)
   assert(Math.cos(t.a-expected)>1-1e-10)
 }
}
