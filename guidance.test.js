const A=require('./arena'),assert=require('node:assert/strict')
const S=require('./sight')
for(const kind of ['homing','straight']){
 const w=A.create(false,0),id=A.join(w,'one',0),q=A.join(w,'target',0)
 const [p,t]=w.planes
 Object.assign(p,{x:0,y:0,a:0,weapon:kind})
 Object.assign(t,{x:35,y:0,a:0})
 A.input(w,id,{fire:true})
 A.step(w,.1)
 assert.equal(t.hp,1000)
 A.input(w,id,{fire:true,switchWeapon:true})
 A.step(w,1.89)
 assert.equal(t.hp,1000)
 assert.ok(A.snapshot(w).planes[0].cooldown>0)
 A.step(w,.3)
 assert.equal(t.hp,kind==='straight'?0:500)
}
const world=A.create(false,0)
const id=A.join(world,'a',0)
const p=world.planes[0]
Object.assign(p,{x:0,y:0,a:0,vx:390,vy:0,speed:390})
A.input(world,id,{right:true,thrust:true})
A.step(world,.1)
assert.ok(p.a-p.frame<.22 && p.a-p.frame>.16)
const me={id:1,team:1,hp:1500,x:0,y:0,a:0,weapon:'straight'}
const target={id:2,team:2,hp:1500,x:760,y:0,vx:0,vy:240}
const snap={planes:[me,target],missiles:[],teams:true}
const lead=S.solve(snap,1)
assert(!lead.fire && lead.aim.y>200)
me.a=A.relative(me,lead.aim).a
const cue=S.solve(snap,1)
assert(cue.fire)
const shot={...me},future={...target}
A.advance(shot,900*cue.time-169.2,me.a)
A.advance(future,240*cue.time,Math.PI/2)
assert.ok(A.relative(shot,future).d<.01)
const friend={...me,id:3}
A.advance(friend,360,me.a)
snap.planes.push(friend)
assert(!S.solve(snap,1).fire)
snap.planes.pop()
me.cooldown=.05
assert(!S.solve(snap,1).fire)
me.cooldown=0
for(const sign of [-1,1]){
 const cam={...me,x:0,y:sign*(A.R*Math.PI/2-300),a:sign*Math.PI/2}
 const t={...target,x:Math.PI*A.R,y:cam.y,vx:0,vy:0}
 const out=S.solve({planes:[cam,t],missiles:[]},1)
 assert.ok(out.fire&&Math.abs(out.time-(600+169.2)/900)<1e-6)
}
console.log('Point-blank cooldown, turning, interception, moving aim and polar shot OK')
