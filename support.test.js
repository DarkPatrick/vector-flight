const A=require('./arena'),B=require('./bases'),T=require('./terrain'),assert=require('node:assert/strict')
const m={x:0,y:0,a:0,aim:A.advance({x:0,y:0},3200,.58)}
for(let i=0;i<120;i++)A.flyStraight(m,1/60)
assert(Math.abs(m.trim-Math.PI/6)<1e-8)
const w=A.create(false,0),id=A.join(w,'test',0)
Object.assign(w.planes[0],{x:0,y:0,a:0})
const base={x:300,y:150,hp:200,id:-1,nextFire:999}
const pl={x:300,y:300,r:150,bases:[base],id:1}
T.init(pl);w.planets=[pl];w.defenses=B
A.input(w,id,{fire:true});A.step(w,.9)
assert.equal(w.missiles.length,1)
assert(w.missiles[0].y>0 && !w.missiles[0].turn)
const control={...pl,bases:[]}
const flight=A.create(false,0),pilot=A.join(flight,"control",0)
Object.assign(flight.planes[0],{x:0,y:0,a:0})
flight.planets=[control]
A.input(flight,pilot,{fire:true});A.step(flight,.9)
assert(A.relative(flight.missiles[0],w.missiles[0]).d<1e-6)
const saved=pl.ground.count
T.carve(pl,base)
assert(pl.ground.count<saved && base.hp===200)
for(let i=0;i<8;i++){
 const spot={x:base.x,y:base.y}
 A.advance(spot,28,i*Math.PI/4)
 T.carve(pl,spot)
}
assert.equal(base.hp,0)
assert(pl.ground.count>0)
console.log('30 degree cap, no homing on base, partial and complete support loss OK')


