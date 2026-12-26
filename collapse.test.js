const assert=require('node:assert/strict')
const A=require('./arena'),T=require('./terrain'),B=require('./bases'),P=require('./physics')
function point(pl,x,y){return A.advance({x:pl.x,y:pl.y},Math.hypot(x,y),Math.atan2(y,x))}
for(const y of [0,-2570]){
 const pl={x:7,y,r:144,bases:[],shield:15}
 const a={...point(pl,-144,0),hp:200,id:-1,nextFire:999}
 const b={...point(pl,144,0),hp:200,id:-2,nextFire:999}
 pl.bases=[a,b]
 T.init(pl)
 const w={planets:[pl],planes:[],missiles:[],time:0}
 const start=A.relative(a,b).d
 for(let j=-150;j<=150;j+=18)T.carve(pl,point(pl,0,j),32)
 const count=pl.ground.count,center={...pl.massCenter}
 assert(count<pl.ground.initialCount && count>0)
 const p=point(center,300,0)
 const ratio=P.gravity(p,[pl],A.relative).x/P.gravity(p,[{...center,r:144}],A.relative).x
 assert(Math.abs(ratio-count/pl.ground.initialCount)<1e-8)
 for(let i=0;i<200;i++)B.tick(w,1/30)
 assert(!pl.ground.settling)
 assert.equal(pl.ground.count,count)
 assert(A.relative(a,b).d<start-40)
 assert(A.relative(center,pl.massCenter).d<.1)
 assert.equal(a.hp+b.hp,400)
 assert.equal(pl.shield,15)
 a.hp=0;B.tick(w,.1);assert.equal(pl.shield,15)
 b.hp=15
 assert(B.ram(w,b))
 assert.equal(pl.shield,0)
 w.time=500;B.tick(w,.1);assert.equal(pl.shield,0)
}
for(const head of [true,false]){
 const w=A.create(false,0)
 A.join(w,'one',0);A.join(w,'two',0)
 const [p,q]=w.planes
 Object.assign(p,{bot:true,x:1000,y:0,a:0,vx:330,vy:0,speed:330,nextLaunch:99})
 Object.assign(q,{bot:true,x:head?1430:1220,y:head?0:-220,a:head?Math.PI:Math.PI/2,vx:head?-330:0,vy:head?0:330,speed:330,nextLaunch:99})
 let min=Infinity
 for(let i=0;i<60;i++){
  A.step(w,1/30)
  min=Math.min(min,A.relative(p,q).d)
  assert(!p.dead&&!q.dead)
 }
 assert(min>35)
}
console.log('Mass, settling, base transport, permanent shield loss and evasive maneuvers OK')
{
let seed=1122
const rand=()=>((seed=(seed*1664525+1013904223)>>>0)/4294967296)
let failures=0,limit=0
for(let k=0;k<200;k++){
 const pl={x:300,y:0,r:150,bases:[]}
 const g=T.init(pl)
 for(let i=0;i<60;i++)T.carve(pl,{x:300+340*(rand()-.5),y:340*(rand()-.5)},29)
 const initial=g.count
 for(let i=0;i<4*g.n && g.settling;i++)T.settle(pl,.25)
 if(g.steps>=3*g.n)limit++
 const seen=new Set(),todo=[g.cells.indexOf(1)]
 while(todo.length){const j=todo.pop();if(!g.cells[j]||seen.has(j))continue;seen.add(j);todo.push(j+1,j-1,j+g.n,j-g.n)}
 if(seen.size!==initial)failures++;assert.equal(g.cells.reduce((n,x)=>n+x,0),initial)
}
assert.equal(failures,0);assert.equal(limit,0)
}
{
 const b={x:150,y:0,id:-1,hp:200}
 const pl={x:0,y:0,r:150,bases:[b],shield:15}
 T.init(pl)
 T.carve(pl,b,45)
 assert(b.dead&&pl.ground.count>0)
 assert.equal(pl.shield,0)
 B.tick({planets:[pl],planes:[],time:1000,missiles:[]},.1)
 assert.equal(pl.shield,0)
}

// A long approach does not mean a stall. All four quadrants move each tick.
{
 const D=require('./debris'),pl={x:0,y:0,r:800,bases:[]}
 const g=T.init(pl),h=(g.n-1)/2
 for(let i=0;i<g.cells.length;i++){
   if(Math.abs(i%g.n-h)<15||Math.abs(Math.floor(i/g.n)-h)<15)g.cells[i]=0
 }
 const mass=g.cells.reduce((sum,v)=>sum+v,0)
 for(let tick=0;tick<10;tick++){
   const map=D.step(g,true)
   assert.equal(g.parts,4)
   assert.equal(map.filter((j,i)=>j>=0&&j!==i).length,mass)
   assert.equal(g.cells.reduce((sum,v)=>sum+v,0),mass)
 }
}
