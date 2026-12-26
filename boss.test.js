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

{
 const {w,b,p}=duel()
 b.bot=false
 const hit=owner=>{
   w.tracers=[{x:b.x+22,y:b.y,a:Math.PI,owner,gun:true,speed:1500,age:0}]
   A.step(w,.01)
 }
 F.activate(b,0)
 for(let i=0;i<3;i++)hit(p.id)
 assert.equal(p.bossDamage,0)
 hit(p.id)
 assert.equal(A.snapshot(w).planes[0].bossDamage,2)
 w.planets=[{team:1,x:5000,y:0,r:100,bases:[{id:-1}]}]
 hit(-1)
 assert.equal(A.snapshot(w).baseDamage[1],2)
 b.hp=77
 p.x=b.x+12
 A.step(w,.01)
 assert.equal(p.bossDamage,79)
}
for(const teams of [true,false]){
 const B=require('./bases'),w=A.create(teams,0)
 const b=A.addBoss(w)
 Object.assign(b,{bot:false,x:1300,y:50})
 const base={id:-1,x:800,y:0,hp:20000,nextFire:0}
 w.planets=[{id:1,team:0,x:0,y:0,r:800,bases:[base]}]
 w.missiles=[{owner:b.id,id:33,x:1100,y:0,a:Math.PI,age:0,speed:900,kind:'straight'}]
 B.tick(w,.01)
 assert.equal(w.missiles.length,1)
 assert(!w.tracers?.length)
 const m={owner:-1,id:34,x:900,y:0,a:0,age:0,speed:555,kind:'homing'}
 w.missiles=[m]
 A.step(w,.01)
 assert.equal(m.turn,0)
 A.join(w,'pilot',1)
 Object.assign(w.planes.find(q=>q!==b),{x:1200,y:0})
 B.tick(w,.01)
 assert.equal(w.tracers.length,1)
 assert.equal(w.missiles.length,3)
}
