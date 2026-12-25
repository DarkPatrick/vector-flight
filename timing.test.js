const a=require('./arena'),assert=require('node:assert/strict')
for(const tick of [.04,1/60,.011]){
 const w=a.create(false,0),id=a.join(w,'x',0)
 a.input(w,id,{fire:true})
 a.step(w,tick)
 const first=a.snapshot(w).missiles[0]
 assert.ok(first.id && Math.abs(first.remaining-(5-tick))<1e-8)
 a.input(w,id,{fire:false})
 a.step(w,4.999-tick)
 assert.equal(a.snapshot(w).missiles.length,1)
 a.step(w,.001)
 assert.equal(a.snapshot(w).missiles.length,0)
 assert.equal(a.snapshot(w).explosions.length,1)
 a.input(w,id,{fire:true})
 a.step(w,tick)
 assert.notEqual(a.snapshot(w).missiles[0].id,first.id)
}
console.log('5s timeout, countdown, rearm OK')
