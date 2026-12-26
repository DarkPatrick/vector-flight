'use strict';
(function(){
  // Great-circle distance to a constant-velocity target changes more slowly
  // than the tracer travels, so there is at most one intercept.
  function lead(from,target,A){
    const speed=target.kind?target.speed:Math.hypot(target.vx||0,target.vy||0);
    const bearing=target.kind?target.a:Math.atan2(target.vy||0,target.vx||0);
    const point={};
    function gap(t){
      point.x=target.x;point.y=target.y;
      if(speed)A.advance(point,speed*t,bearing);
      return A.relative(from,point).d-1500*t;
    }
    let lo=0,hi=Math.min(1,target.remaining??1);
    if(hi<=0||gap(0)>1500+1e-8||gap(hi)>1e-8)return null;
    for(let i=0;i<18;i++){
      const mid=(lo+hi)/2;
      if(gap(mid)>0)lo=mid;
      else hi=mid;
    }
    gap(hi);
    return {x:point.x,y:point.y,t:hi};
  }
  if(typeof module==='object'&&module.exports)module.exports={lead};
  else window.VectorGunSight={lead};
})();
