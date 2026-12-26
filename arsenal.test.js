const assert=require('node:assert/strict')
const A=require('./arena'), B=require('./bases'), T=require('./terrain')
function scene(){
 const w=A.create(false,0),id=A.join(w,'one',0)
 Object.assign(w.planes[0],{x:0,y:0,a:0,weapon:'planetary'})
 return {w,id}
}
{
 const {w,id}=scene()
 A.join(w,'target',0)
 const q=w.planes[1]
 Object.assign(q,{x:180,y:0,a:0})
 A.input(w,id,{gun:true})
 A.step(w,1)
 assert.equal(q.hp,1490)
 assert.equal(w.explosions.length,0)
 A.input(w,id,{gun:false})
 A.step(w,.5)
 assert.equal(q.hp,1490)
}
{
 const {w,id}=scene()
 A.input(w,id,{fire:true})
 A.step(w,.01)
 A.input(w,id,{})
 A.step(w,.4)
 const m=w.missiles[0]
 assert(Math.abs(m.speed-277.5*(.53+.47*.41/.8))<1e-6)
 for(let i=1;i<=10;i++){
   w.tracers=[{x:m.x+12,y:0,a:Math.PI,owner:-1,gun:true,speed:1500,age:0}]
   A.step(w,.01)
   assert.equal(m.hp,20-i*2)
   assert.equal(w.explosions.length,i===10?1:0)
 }
 assert.equal(w.missiles.length,0)
 assert.equal(w.explosions[0].radius,0)
}
for(const intercept of [false,true]){
 const {w,id}=scene()
 const pl={x:1700,y:0,r:800,id:1,margin:180,team:1,
   bases:[{id:-1,x:intercept?900:2500,y:0,hp:20000}]}
 w.planets=[pl];w.defenses=B;T.init(pl)
 const count=pl.ground.count
 A.input(w,id,{fire:true});A.step(w,.01);A.input(w,id,{})
 A.step(w,1.3)
 if(intercept){
   assert(!w.missiles.some(m=>m.owner===id))
   assert.equal(pl.shield,15)
   continue
 }
 A.step(w,2.49)
 assert.equal(pl.shield,15)
 assert.equal(pl.ground.count,count)
 assert(Math.abs(w.missiles[0].fuse-3.93)<.02)
 A.step(w,.1)
 assert.equal(w.missiles.length,1)
 A.step(w,.06)
 assert.equal(w.missiles.length,0)
 assert(Math.abs(900+138.75-w.explosions.find(e=>e.radius===157.5).x)<4)
 assert.equal(w.explosions.find(e=>e.radius===157.5)?.radius,157.5)
 assert(count-pl.ground.count>2000 && count-pl.ground.count<2300)
}

{
 const base={id:-1,x:800,y:0,hp:20000,nextFire:99}
 const pl={x:0,y:0,r:800,id:1,bases:[base]}
 const w={planes:[{x:1400,y:0,hp:1500}],time:0,planets:[pl],missiles:[]}
 for(let i=0;i<60;i++){
   w.time=i/60
   B.tick(w,1/60)
   assert.equal(w.tracers.length,1+Math.floor(i/12))
 }
}
