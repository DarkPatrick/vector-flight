const assert=require('node:assert/strict'), A=require('./arena'), B=require('./bases'), T=require('./terrain'), F=require('./fields')
function setup(){
 const w=A.create(true,0)
 A.join(w,'one',1);A.join(w,'two',2)
 const [p,q]=w.planes
 Object.assign(p,{x:0,y:0,a:0})
 Object.assign(q,{x:2000,y:0,a:0})
 w.defenses=B
 B.populate(w)
 for(let i=0;i<=2;i++)assert.equal(w.planets.filter(b=>b.team===i).length,1)
 const pl=w.planets[0],b=pl.bases[0]
 Object.assign(pl,{x:500,y:0,r:150,margin:52,bases:[b]})
 Object.assign(b,{x:350,y:0,nextFire:999})
 T.init(pl);w.planets=[pl]
 return {w,p,q,b,pl}
}
for(const ally of [true,false]){
 const {w,p,q}=setup()
 q.x=23;if(ally)q.team=p.team
 F.activate(p,0);A.step(w,.01)
 assert(p.dead&&q.dead);assert.equal(w.explosions.length,2)
}
{
 const {w,p,b}=setup()
 p.x=320;F.activate(p,0);F.activate(b,0);A.step(w,.01)
 assert(p.dead);assert.equal(b.hp,18500)
}
{
 const {w,p,pl}=setup()
 p.x=500;F.activate(p,0)
 const before=pl.ground.count;A.step(w,.01)
 assert(p.dead)
 const lost=before-pl.ground.count
 T.init(pl)
 const ratio=lost/T.carve(pl,p)
 assert(ratio>1.3&&ratio<1.7)
}
{
 const {w,p,q}=setup()
 w.planets=[] // compare speeds without differential gravity
 p.vx=q.vx=100
 A.input(w,p.id,{field:true,fire:true});A.step(w,.01)
 assert(Math.abs(p.speed/q.speed-.7)<1e-6)
 const {ready,nextLaunch}=p
 assert(ready>15&&nextLaunch>2)
 A.input(w,p.id,{switchWeapon:true});A.step(w,.01)
 assert.equal(p.ready,ready);assert.equal(p.nextLaunch,nextLaunch)
 assert.equal(p.weapon,'straight')
 for(const hp of [1500,1000]){
   w.missiles.push({x:p.x-9,y:0,a:0,owner:q.id,kind:'straight',age:0,id:w.nextMissileId++})
   A.step(w,.01);assert.equal(p.hp,hp)
 }
}
{
 const {w,p,q,b,pl}=setup()
 pl.team=p.team;b.nextFire=0
 B.tick(w,.01);assert.equal(w.missiles.length,0)
 q.x=100;B.tick(w,.01);assert.equal(w.missiles.length,2)
 A.step(w,.07);assert.equal(w.missiles.length,2);assert.equal(pl.shield,15)
 w.missiles=[];pl.bases.push({...b,x:650,id:-500})
 w.missiles.push({id:900,owner:-500,launchPlanet:pl.id,x:666,y:0,a:Math.PI,age:0,kind:'straight'})
 const count=pl.ground.count
 A.step(w,.04);assert.equal(w.missiles.length,0);assert(pl.ground.count<count)
}
{
 const {w,p,q,b,pl}=setup()
 b.nextFire=0;p.x=710;q.x=850
 B.tick(w,.01);assert.equal(w.missiles.length,0)
 pl.shield=0;pl.restore=40
 w.missiles.push({id:901,owner:p.id,x:290,y:0,a:0,age:0,kind:'straight'})
 A.step(w,.08);assert.equal(b.hp,20000);assert(b.ready>15&&!F.active(b,w.time))
}
console.log('Ramming, field, two cooldowns, horizon, friendly bases and returning salvo OK')
{
 const {w,p,q}=setup()
 p.bot=true
 w.missiles.push({id:900,owner:q.id,x:140,y:0,a:Math.PI,age:0,kind:'straight',speed:900})
 A.step(w,.01);assert(F.active(p,w.time))
 A.step(w,.15);assert.equal(p.hp,1500);assert(!F.active(p,w.time))
}

for(const kind of ['homing','straight']){
 const {w,p,q,b,pl}=setup()
 b.nextFire=0
 B.tick(w,.01)
 const m=w.missiles[0]
 assert.equal(m.launchPlanet,pl.id)
 w.missiles=[m]
 Object.assign(m,{kind,aim:null,a:Math.PI})
 if(kind==='homing'){pl.shield=0;pl.restore=10}
 A.step(w,.16)
 assert.equal(w.missiles.length,1)
 assert.equal(m.exited,true)
 assert(A.relative(pl,m).d>pl.r+52)
 assert.equal(pl.shield,kind==='homing'?0:15)
 pl.shield=15
 p.x=2300;q.x=2400
 m.a=A.relative(m,pl).a
 const initial=pl.ground.count
 A.step(w,.22)
 assert.equal(w.missiles.length,0)
 assert.equal(pl.shield,10)
 assert.equal(b.hp,20000)
 assert.equal(pl.ground.count,initial)
 assert(Math.abs(A.relative(pl,w.explosions[0]).d-pl.r-52)<2.1)
}
