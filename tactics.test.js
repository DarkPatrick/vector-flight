const A=require('./arena'),assert=require('node:assert/strict')
function setup(){
 const w=A.create(true,0)
 const planes=[1,1,2].map((team,i)=>{
   const id=A.join(w,'p'+i,team)
   return Object.assign(w.planes.find(p=>p.id===id),{x:0,y:0,a:0})
 })
 const [bot,ally,target]=planes
 bot.bot=true; ally.y=1600; target.x=420
 return {w,bot,ally,target}
}
{
 const {w,bot,ally}=setup()
 Object.assign(ally,{x:160,y:0})
 for(let i=0;i<5;i++){A.step(w,1/60);assert(!w.missiles.length,'bot fired through ally')}
}
{
 const {w,bot}=setup()
 A.step(w,1/30)
 assert.equal(w.missiles[0]?.kind,'straight','clear lane, aligned target')
}
for(const type of ['straight','homing']){
 const {w,bot,ally,target}=setup()
 bot.bot=false
 Object.assign(ally,{x:60,y:0,hp:500})
 Object.assign(target,{x:95,y:0})
 if(type==='straight')A.input(w,bot.id,{switchWeapon:true})
 A.step(w,1/60)
 A.input(w,bot.id,{fire:true})
 A.step(w,.19)
 assert.equal(ally.hp,0)
 assert.equal(bot.score,0)
 assert.equal(bot.hp,1500)
 assert.equal(target.hp,1200)
}
console.log('Bot lane safety, weapon choice, friendly kill and splash OK')
for(const allyNearby of [false,true]){
 const {w,bot,ally,target}=setup()
 bot.bot=false
 A.input(w,bot.id,{fire:true})
 A.step(w,.02)
 A.input(w,bot.id,{})
 bot.bot=true
 const m=w.missiles[0]
 Object.assign(m,{x:480,y:0,a:0})
 if(allyNearby)Object.assign(ally,{x:480,y:65})
 A.step(w,.01)
 assert.equal(w.missiles.length,allyNearby?1:0)
 assert.equal(target.hp,allyNearby?1500:1200)
 assert.equal(ally.hp,1500)
}
{
 const {w,bot}=setup()
 bot.bot=false
 A.input(w,bot.id,{fire:true})
 A.step(w,.04)
 A.input(w,bot.id,{fire:true,switchWeapon:true})
 A.step(w,.15)
 assert.equal(w.missiles.length,0)
 assert.equal(w.explosions.length,1)
 A.step(w,.55)
 assert.equal(w.explosions.length,0)
 assert.equal(w.missiles.length,0)
}
console.log('Near miss, ally exclusion, held trigger and effect expiry OK')

// High inertia leaves too little room for a brake-only dodge.
for(const a of [Math.PI, Math.PI*.75]){
 const w=A.create(false,0)
 A.join(w,'bot',0); A.join(w,'pilot',0)
 const [p,q]=w.planes
 Object.assign(p,{bot:true,x:848,y:0,a:0,vx:380,vy:0,speed:380,nextLaunch:99})
 Object.assign(q,{x:1000-152*Math.cos(a),y:-152*Math.sin(a),a,
   vx:380*Math.cos(a),vy:380*Math.sin(a),speed:380,nextLaunch:99})
 q.keys.thrust=true
 for(let i=0;i<60;i++){
   A.step(w,1/30)
   assert.ok(!p.dead && !q.dead,'avoid crossing pilot at '+a)
 }
}
