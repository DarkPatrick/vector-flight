const A=require('./arena'),assert=require('node:assert/strict')
const near=(a,b)=>assert(Math.abs(a-b)<1e-5,a+' vs '+b)
for(const [weapon,peak] of [['planetary',277.5],['straight',900],['homing',555]]){
 for(const [vx,vy] of [[0,0],[390,0],[-390,0],[0,390],[0,-390]]){
  const w=A.create(false,0),id=A.join(w,'pilot',0),p=w.planes[0]
  Object.assign(p,{weapon,x:2000,y:0,a:0,vx,vy,speed:Math.hypot(vx,vy)})
  A.input(w,id,{fire:true,gun:true})
  A.step(w,.01)
  A.input(w,id,{})
  const m=w.missiles[0],g=w.tracers[0]
  const scale=Math.min(.25,peak*.30/(p.speed||1))
  const initial=Math.hypot(.53*peak+scale*p.vx,scale*p.vy)
  near(m.initial,initial)
  near(m.speed,initial+(peak-initial)/80)
  near(g.speed,Math.hypot(1400+.25*p.vx,.25*p.vy))
  if(vy)assert(Math.sign(g.a)===Math.sign(vy)&&Math.sign(m.a)===Math.sign(vy))
  const start={x:p.x,y:p.y}
  A.step(w,.79)
  near(m.speed,peak)
  near(A.relative(start,m).d,.4*(initial+peak))
  A.step(w,.5)
  near(m.speed,peak)
 }
}
