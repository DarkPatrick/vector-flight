const assert=require('node:assert/strict')
const A=require('./arena'), F=require('./fields')
for(const teams of [true,false]){
 const w=A.create(teams,9)
 A.join(w,'pilot',1)
 const b=A.addBoss(w)
 assert.equal(A.addBoss(w),b)
 assert.equal(b.team,0)
 assert.equal(w.planes.length,11)
 A.join(w,'pilot2',2)
 assert.equal(w.planes.length,11)
 assert(w.planes.includes(b))
 assert.equal(b.hp,15000)
}
function duel(){
 const w=A.create(true,0)
 A.join(w,'pilot',1)
 const b=A.addBoss(w),p=w.planes[0]
 Object.assign(b,{x:1000,y:0,a:0})
 Object.assign(p,{x:1500,y:0,a:0})
 return {w,p,b}
}
{
 const {w,b}=duel()
 A.step(w,.01)
 assert.deepEqual(w.missiles.map(m=>m.kind).sort(),['homing','straight'])
 assert(A.relative(...w.missiles).d>15)
 assert(w.missiles.every(m=>m.owner===b.id))
 A.step(w,.1)
 assert.equal(w.missiles.length,2)
}
{
 const {w,b,p}=duel()
 b.bot=false;p.x=3000
 for(const plane of [b,p])A.input(w,plane.id,{thrust:true})
 A.step(w,3)
 assert.equal(b.speed,585)
 assert.equal(p.speed,390)
 Object.assign(b,{vx:0,vy:0,a:0})
 Object.assign(p,{vx:0,vy:0,a:0})
 for(const plane of [b,p])A.input(w,plane.id,{right:true})
 A.step(w,.01)
 assert(Math.abs(b.a/p.a-1.5)<1e-6)
}
{
 const {w,b,p}=duel()
 F.activate(b,0)
 p.x=1020
 A.step(w,.01)
 assert(p.dead)
 assert.equal(b.hp,13500)
 assert.equal(b.charges,3)
 assert(!w.finished)
}
for(const ram of [true,false]){
 const {w,p,b}=duel()
 b.hp=ram?1500:2
 if(ram)p.x=1010
 else w.tracers=[{x:1020,y:0,a:Math.PI,owner:p.id,gun:true,speed:1500,age:0}]
 A.step(w,.3)
 assert(b.dead)
 assert.equal(p.score,1)
 assert.equal(w.finished.killer,p.name)
 const final=A.snapshot(w)
 A.step(w,8)
 assert.deepEqual(A.snapshot(w),final)
}
