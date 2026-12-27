const assert=require('node:assert/strict')
const A=require('./arena'), S=require('./sight'), G=require('./gunsight')
for(const y of [1000,-1000,1300,-1300]){
 const w=A.create(false,0),id=A.join(w,'pilot',0)
 A.join(w,'target',0)
 const [p,q]=w.planes
 Object.assign(p,{x:2000,y:0,a:0,weapon:'straight'})
 Object.assign(q,{x:2680,y:0,a:0})
 w.sight=S;w.planets=[{x:2200,y,r:800,bases:[]}];w.viewport={w:2000,h:1200}
 const before=JSON.stringify(A.snapshot(w))
 const lead=G.lead(p,q,A,w)
 assert(lead.y*Math.sign(y)>15)
 const cue=S.solve(A.snapshot(w),id)
 assert(cue.aim.y*Math.sign(y)>60)
 assert.equal(JSON.stringify(A.snapshot(w)),before)
 p.a=A.relative(p,cue.marker).a
 const shot=S.solve(A.snapshot(w),id)
 assert(shot.fire)
 A.input(w,id,{fire:true});A.step(w,.01);A.input(w,id,{})
 A.step(w,shot.time+.12)
 assert.equal(q.hp,1000)
}
{
 const w=A.create(false,0)
 w.planets=[{x:0,y:1100,r:800,bases:[]}]
 const p={x:2*Math.PI*A.R-1,y:0,a:0,vx:100,vy:0}
 const point=A.predict(w,p)(.015)
 assert(A.relative(p,point).d<3)
}
for(const off of [-80,80]){
 const w=A.create(false,0)
 A.join(w,'pilot',0)
 const b=w.planes[0];Object.assign(b,{bot:true,x:2000,y:0,a:0})
 w.planets=[{x:2100,y:1100,r:800,bases:[],team:0}]
 w.missiles=[{kind:'straight',a:Math.PI,speed:900,x:2580,y:off,age:1,owner:44}]
 A.step(w,.01)
 assert.equal(b.keys.left||b.keys.right,off>0,'relative gravity changes dodge decision')
}
