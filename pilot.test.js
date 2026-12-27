const A=require('./arena'),assert=require('node:assert/strict')
function duel(){
 const w=A.create(false,0)
 A.join(w,'bot',0);A.join(w,'pilot',0)
 const [p,q]=w.planes
 Object.assign(p,{bot:true,x:1000,y:0,a:0})
 Object.assign(q,{x:1500,y:0,a:0})
 return {w,p,q}
}
for(const sign of [-1,1]){
 const {w,p,q}=duel()
 Object.assign(p,{vy:sign*330,speed:330,a:-Math.asin(sign*82.5/477)})
 A.step(w,.001)
 assert.equal(w.missiles[0]?.kind,'straight')
 assert(Math.abs(w.missiles[0].a)<.01)
 p.bot=false;A.input(w,p.id,{})
 A.step(w,.9)
 assert.equal(q.hp,1000)
}
for(const sign of [-1,1]){
 const {w,p,q}=duel()
 Object.assign(p,{vy:sign*330,speed:330,nextLaunch:99,a:-Math.asin(sign*82.5/1400)})
 A.step(w,.001)
 assert.equal(w.tracers?.length,1)
 p.bot=false;A.input(w,p.id,{})
 A.step(w,.4)
 assert.equal(q.hp,1498)
}
for(const ramp of [true,false]){
 const {w,p,q}=duel()
 q.x=4000
 w.missiles.push({id:9,owner:q.id,kind:'straight',x:1420,y:0,a:Math.PI,
   speed:477,initial:477,peak:ramp?900:477,age:0,motorTime:0})
 A.step(w,.01)
 assert.equal(p.keys.left||p.keys.right,ramp,'only accelerating threat reaches pilot inside horizon')
}
