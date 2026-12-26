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
 assert.equal(q.hp,1496)
 assert.equal(w.explosions.length,0)
 A.input(w,id,{gun:false})
 A.step(w,.5)
 assert.equal(q.hp,1496)
}
{
 const {w,id}=scene()
 A.input(w,id,{fire:true})
 A.step(w,.01)
 A.input(w,id,{})
 A.step(w,.4)
 const m=w.missiles[0]
 assert.equal(m.speed,277.5)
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
 A.step(w,1)
 if(intercept){
   assert(!w.missiles.some(m=>m.owner===id))
   assert.equal(pl.shield,15)
   continue
 }
 A.step(w,2.6)
 assert.equal(pl.shield,15)
 assert.equal(pl.ground.count,count)
 assert(Math.abs(w.missiles[0].fuse-4.24)<.06)
 A.step(w,.8)
 assert.equal(w.explosions.find(e=>e.radius===315)?.radius,315)
 assert(pl.ground.count<count-7000)
}
