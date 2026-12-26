const A=require('./arena'),assert=require('node:assert/strict')
for(const team of [1,2]){
 const w=A.create(true,1)
 A.join(w,'pilot',team)
 assert.equal(w.planes.find(p=>p.bot).team,3-team)
}
const w=A.create(true,0)
for(const [team,x] of [[1,Math.PI*2*A.R-10],[2,19],[2,85],[1,55],[2,150]]){
 const id=A.join(w,'p',team)
 Object.assign(w.planes.find(p=>p.id===id),{x,y:100,a:0})
}
const [pilot,victim]=w.planes
A.input(w,pilot.id,{fire:true})
A.step(w,.035)
assert.deepEqual(w.planes.map(p=>p.hp),[1500,1000,1200,1200,1500])
A.input(w,pilot.id,{})
A.step(w,2)
A.input(w,pilot.id,{fire:true})
victim.hp=5
victim.a=Math.PI/2
A.input(w,victim.id,{fire:true})
A.step(w,.035)
assert.equal(victim.hp,0)
assert.ok(w.missiles.some(m=>m.owner===victim.id))
console.log("team balance, wrap hit, splash, allies and missile survival OK")


