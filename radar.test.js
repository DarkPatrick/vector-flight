const assert=require('node:assert/strict')
const A=require('./arena'),C=require('./client')
const R=A.R,pi=Math.PI,L=2*pi*R
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' != '+y)
for(const sign of [-1,1]){
 const cam={x:0,y:sign*(pi*R/2-800),frame:0}
 const target={x:pi*R,y:cam.y}
 const mark=C.radarMark(cam,target)
 near(mark.x,0);near(mark.y,sign);assert.ok(mark.edge)
 const before=C.project(cam,target)
 A.advance(cam,900,sign*pi/2)
 const after=C.project(cam,target)
 near(after.x,0);near(after.y,sign*700)
 near(before.y-after.y,sign*900)
 assert.equal(C.radarMark(cam,target).edge,false)
}
for(const [x,tx,dx] of [[L-2,3,5],[3,L-2,-5]]){
 const mark=C.radarMark({x,y:0,frame:pi/2},{x:tx,y:0})
 near(mark.x,0);near(mark.y,-dx/1250)
}
for(const d of [1249,1250,1251,pi*R]){
 const mark=C.radarMark({x:0,y:0,frame:0},{x:d,y:0})
 near(mark.x,Math.min(1,d/1250));near(mark.y,0);assert.equal(mark.edge,d>1250)
}
const w=A.create(false,0),id=A.join(w,'test',0)
Object.assign(w.planes[0],{x:0,y:0,a:pi/2,vx:300,vy:0})
A.input(w,id,{left:true})
A.step(w,.05)
near(w.planes[0].y,0);assert.ok(w.planes[0].x>10)
console.log('Radar, poles, seam, range and inertia OK')
