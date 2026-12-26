const T=require('./terrain.js');
const assert=require('node:assert/strict'),A=require('./arena'),C=require('./client'),S=require('./sight'),B=require('./bases')
const w=A.create(true,0),id=A.join(w,'pilot',1)
A.join(w,'ally',1);A.join(w,'target',2)
const [p,q,t]=w.planes
Object.assign(p,{x:0,y:0,a:0,frame:0,weapon:'straight'})
Object.assign(q,{x:0,y:1600})
Object.assign(t,{x:600,y:38})
w.sight=S;w.playerId=id
w.viewport={w:390,h:900}
assert.equal(S.solve(A.snapshot(w),id),null)
w.viewport.w=1366
assert(S.solve(A.snapshot(w),id).fire)
const colors=[p.id,q.id,t.id,-1].map(owner=>C.missileColor(A.snapshot(w),id,{owner}))
assert.equal(new Set(colors).size,4)
A.input(w,id,{fire:true});A.step(w,.4)
assert(w.missiles[0].trim>0&&w.missiles[0].trim<=Math.PI/6)
A.step(w,.5);assert.equal(t.hp,1000)
w.defenses=B; B.populate(w)
assert.equal(w.planets.length,3)
const body=w.planets[0],base=body.bases[0]
w.planets=[body];body.bases=[base]
Object.assign(body,{x:500,y:0,r:150,margin:52});Object.assign(base,{x:350,y:0,nextFire:0})
T.init(body);const initial=body.ground.count;Object.assign(t,{x:720,y:0})
A.input(w,id,{})
w.viewport.w=1600;B.tick(w,.01)
assert.equal(w.missiles.length,2)
assert(w.missiles.every(m=>m.owner===base.id&&Math.cos(m.a)<0))
const v=C.createView();C.stepView(v,A.snapshot(w),.016,id)
assert.equal(v.missiles.size,2)
w.missiles=[];base.nextFire=999
assert(!S.solve(A.snapshot(w),id).fire)
for(let i=0;i<12;i++){
 // Reset the firing position between salvos to isolate structural damage from gravity.
 Object.assign(p,{x:0,y:0,vx:0,vy:0,a:0,nextLaunch:0})
 A.input(w,id,{fire:true});A.step(w,.64);A.input(w,id,{});A.step(w,.01)
 if(i===2){assert.equal(body.shield,0);assert.equal(base.hp,20000)}
 if(i===7)assert.equal(base.hp,0)
}
assert(body.ground.count<initial && body.ground.count>0)
console.log('Visibility, trim hit, faction colors, paired salvo, cover and destruction OK')

for(let run=0;run<30;run++){
 const scene=A.create(true,9)
 A.join(scene,'pilot',1)
 scene.defenses=B;scene.sight=S;B.populate(scene)
 assert.equal(scene.planets.length,3)
 for(const x of scene.planets)for(const y of scene.planets){
   if(x!==y)assert(A.relative(x,y).d>=1250)
 }
 if(run>=3)continue
 for(let j=0;j<600;j++){
   A.step(scene,1/30)
   for(const ship of scene.planes){
     assert(Number.isFinite(ship.x+ship.y+ship.speed))
     if(ship.hp)for(const body of scene.planets)if(!body.dead)assert(!T.solid(body,ship))
   }
 }
}
console.log('Random maps and 10-pilot obstacle clearance OK')

