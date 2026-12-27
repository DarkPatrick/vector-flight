'use strict';
(function(){
  // Great-circle distance to a constant-velocity target changes more slowly
  // than the tracer travels, so there is at most one intercept.
  const rounds=typeof module==='object'?require('./ordnance'):window.VectorOrdnance;
  function lead(from,target,A,world){
    const path=world?.planets?.length&&A.predict(world,target);
    const speed=target.kind?target.speed:Math.hypot(target.vx||0,target.vy||0);
    const bearing=target.kind?target.a:Math.atan2(target.vy||0,target.vx||0);
    const point={},vx=(from.vx||0)*.25,vy=(from.vy||0)*.25;
    function gap(t){
      point.x=target.x;point.y=target.y;
      const travel=target.kind?rounds.forecast(target,t):speed*t;
      if(path)Object.assign(point,path(t));
      else if(speed)A.advance(point,travel,bearing);
      const r=A.relative(from,point);
      const x=r.d*Math.cos(r.a)-vx*t,y=r.d*Math.sin(r.a)-vy*t;
      point.course=Math.atan2(y,x);
      return Math.hypot(x,y)-1400*t;
    }
    let lo=0,hi=Math.min(1,target.remaining??1);
    if(hi<=0||gap(0)>1400+Math.hypot(vx,vy)+1e-8||gap(hi)>1e-8)return null;
    for(let i=0;i<18;i++){
      const mid=(lo+hi)/2;
      if(gap(mid)>0)lo=mid;
      else hi=mid;
    }
    gap(hi);
    const mark={x:from.x,y:from.y};
    A.advance(mark,1400*hi,point.course);
    return {x:mark.x,y:mark.y,t:hi};
  }
  if(typeof module==='object'&&module.exports)module.exports={lead};
  else window.VectorGunSight={lead};
})();
