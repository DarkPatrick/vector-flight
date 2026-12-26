const A=require('./arena'),assert=require('node:assert/strict')
function setup(){
 const w=A.create(true,0)
 for(let i=0;i<3;i++){
  const id=A.join(w,'p'+i,i===2?2:1)
  Object.assign(w.planes.find(p=>p.id===id),{x:1000+500*i,y:0,a:0})
 }
 return [w,...w.planes]
}
function round(w,p,x,a=0,y=0){
 const m={x,y,a,id:w.nextMissileId++,owner:p.id,kind:'straight',age:0,speed:900}
 w.missiles.push(m);p.missileId=m.id;return m
}
{
 const [w,p,q,t]=setup()
 for(const pilot of [p,p,q]){round(w,pilot,t.x-9);A.step(w,.01)}
 assert.equal(p.assists,1);assert.equal(q.score,1);assert.equal(q.assists,0)
 assert(t.dead)
 A.step(w,3.02);assert(!t.dead)
 Object.assign(t,{x:2000,y:0})
 A.input(w,t.id,{fire:true});round(w,p,1991)
 A.step(w,.02);assert.equal(t.hp,1500);assert.equal(t.missileId,null)
 w.missiles=[];p.missileId=null
 q.x=t.x;A.step(w,.01);assert(!q.dead&&!t.dead);q.x=1500
 A.step(w,1.9);assert.equal(t.missileId,null)
 A.step(w,.1);assert(t.missileId!=null)
}
for(const head of [false,true]){
 const [w,p,q,t]=setup()
 p.vx=160;t.vx=head?-140:30;t.x=1026
 A.step(w,.02);assert(p.dead&&t.dead);assert.equal(p.score,1);assert.equal(t.score,+head)
}
{
 const [w,p,q]=setup()
 p.vx=160;q.x=1026;A.step(w,.02)
 assert.equal(p.teamKills,1);assert.equal(p.score,0)
}
for(const gap of [0,12]){
 const [w,p,q]=setup()
 round(w,p,2*Math.PI*A.R-13);round(w,q,13,Math.PI,gap)
 A.step(w,1/30)
 assert.equal(w.missiles.length,gap?2:0)
 if(!gap){assert.equal(w.explosions.length,2);assert.equal(p.missileId,null);assert.equal(q.missileId,null)}
}
{
 const [w,p,q]=setup()
 w.planets=[{x:1000,y:200,r:160}]
 const m=round(w,p,950)
 A.step(w,.2)
 assert(p.vy>55&&m.y>4)
}
console.log('Grace, assist, ram scoring, seam interception, near miss and gravity OK')
{
 const [w,p,q,t]=setup()
 p.bot=true;p.a=0
 w.planets=[{x:1220,y:0,r:160,bases:[]}]
 A.step(w,.01)
 assert(p.keys.brake && (p.keys.left||p.keys.right))
}
{
 const [w,p,q,t]=setup()
 t.safeUntil=2
 round(w,p,t.x-9)
 A.step(w,.01);assert.equal(t.hp,1500)
 A.input(w,p.id,{})
 w.missiles=[]
 round(w,p,t.x-9).age=4.999
 A.step(w,.01);assert.equal(t.hp,1500)
 t.hp=5;t.safeUntil=0
 round(w,p,t.x-9);A.step(w,.01)
 assert.equal(p.score,1);assert.equal(p.assists,0)
}

