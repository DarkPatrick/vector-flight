'use strict';

(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module !== null && module.exports) module.exports = api;
  root.VEKTOR = api;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { api.boot(); });
    } else {
      api.boot();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  /* ------------------------------------------------------------------ */
  /* constants                                                           */
  /* ------------------------------------------------------------------ */

  var WORLD = 6000;
  var HALF = WORLD / 2;
  var RADAR_RANGE = 1250;
  var MAX_HP = 1500;
  var NAME_MAX = 20;
  var GRID = 300;
  var STAR_CELL = 700;
  var EXPLOSION_LIFE = 0.5;
  var SPLASH_RADIUS = 105;

  var DEFAULTS = { name: 'Pilot', teams: 0, team: 1, bots: 4 };

  var COLORS = {
    self: '#5ef2c0',
    ally: '#4fd6ff',
    enemy: '#ff7a6b',
    grid: 'rgba(94,242,192,0.10)',
    gridBold: 'rgba(94,242,192,0.18)',
    label: 'rgba(150,235,215,0.45)'
  };

  /* ------------------------------------------------------------------ */
  /* geometry / math                                                     */
  /* ------------------------------------------------------------------ */

  function wrap(v) {
    v = Number(v) % WORLD;
    if (!isFinite(v)) v = 0;
    if (v < 0) v += WORLD;
    return v;
  }

  function wrapDelta(d) {
    d = Number(d);
    if (!isFinite(d)) return 0;
    if (d > HALF) return d - WORLD;
    if (d < -HALF) return d + WORLD;
    return d;
  }

  function clamp(v, lo, hi) {
    v = Number(v);
    if (!isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }


  const planet = typeof module !== 'undefined' ? require('./arena.js') : window.VectorArena;
  // Azimuthal equidistant projection around the pilot. The basis travels with the plane.
  function project(cam, target) {
    const {d,a} = planet.relative(cam,target);
    const bearing = a - (cam.frame || 0);
    return {x:d*Math.cos(bearing), y:d*Math.sin(bearing), d, bearing};
  }
  function radarMark(cam,target) {
    const p = project(cam,target);
    const scale = Math.max(RADAR_RANGE,p.d);
    return {x:p.x/scale,y:p.y/scale,edge:p.d>RADAR_RANGE};
  }
  function heading(cam,p) {
    const q=project(cam,p);
    if(q.d<1e-6) return p.a-(cam.frame||0);
    // Compare the local course with the reverse bearing, then carry it to the viewer.
    return p.a-planet.relative(p,cam).a+Math.PI+q.bearing;
  }
  function cleanText(v, dflt, max) {
    var s = v == null ? '' : String(v).trim();
    if (!s) s = dflt;
    if (s.length > max) s = s.slice(0, max);
    return s;
  }

  function sanitizeConfig(raw) {
    var src = raw || {};
    var teams = src.teams === true || src.teams === 1 || src.teams === '1' || src.teams === 'true';
    var team = Math.floor(Number(src.team));
    if (!isFinite(team)) team = DEFAULTS.team;
    team = team === 2 ? 2 : 1;
    var bots = Math.floor(Number(src.bots));
    if (!isFinite(bots)) bots = DEFAULTS.bots;
    return {
      name: cleanText(src.name, DEFAULTS.name, NAME_MAX),
      teams: teams,
      team: teams ? team : 0,
      bots: clamp(bots, 0, 9)
    };
  }

  /** alive and without an active missile */
  function isReady(snap, id) {
    if (!snap || !Array.isArray(snap.planes)) return false;
    var me = null;
    for (var i = 0; i < snap.planes.length; i++) {
      if (snap.planes[i].id === id) { me = snap.planes[i]; break; }
    }
    if (!me || !(me.hp > 0)) return false;
    return missileReady(snap, id);
  }

  function missileReady(snap, id) {
    if (!snap || !Array.isArray(snap.missiles)) return true;
    for (var i = 0; i < snap.missiles.length; i++) {
      if (snap.missiles[i].owner === id) return false;
    }
    return true;
  }

  /** the missile currently owned by `id`, if any (carries id + remaining seconds) */
  function activeMissile(snap, id) {
    if (!snap || !Array.isArray(snap.missiles)) return null;
    for (var i = 0; i < snap.missiles.length; i++) {
      if (snap.missiles[i].owner === id) return snap.missiles[i];
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* interpolation view state                                            */
  /* ------------------------------------------------------------------ */

  function createView() {
    return {
      planes: new Map(),
      missiles: new Map(),
      trails: new Map(),
      explosions: [],
      cam: null
    };
  }


  function stepView(view,snap,dt,id) {
    view.cam=snap.planes.find(p=>p.id===id);
    view.planes.clear();
    for(const p of snap.planes){
      view.planes.set(p.id,{...p,dead:p.hp<=0});
      let trail=view.trails.get(p.id)||[];
      if(p.hp<=0||p.speed<5)trail=[];
      else if(!trail.length||planet.relative(trail[trail.length-1],p).d>4){
        trail.push({x:p.x,y:p.y});
        if(trail.length>25)trail.shift();
      }
      view.trails.set(p.id,trail);
    }
    view.missiles=new Map(snap.missiles.map(m=>[m.id,m]));
    view.explosions=snap.explosions.map(e=>({...e,age:0.5-e.t}));
    return view;
  }

  function drawSurface(ctx,w,h,cam) {
    const unit=planet.R*Math.PI/180, limit=Math.min(Math.hypot(w,h)/2+100,planet.R*2.9);
    ctx.save();
    ctx.translate(w/2,h/2);
    ctx.lineWidth=1;
    ctx.font='10px monospace';
    ctx.fillStyle=COLORS.label;
    function trace(lon,lat,dlon,dlat,n){
      let linked=false;
      for(let j=0;j<=n;j++){
        const point=project(cam,{x:(lon+dlon*j)*unit,y:(lat+dlat*j)*unit});
        if(point.d>limit){linked=false;continue}
        if(linked)ctx.lineTo(point.x,point.y);
        else ctx.moveTo(point.x,point.y);
        linked=true;
      }
    }
    ctx.beginPath();
    for(let lon=0;lon<360;lon+=15)trace(lon,-90,0,3,60);
    for(let lat=-75;lat<=75;lat+=15)trace(0,lat,3,0,120);
    ctx.strokeStyle='rgba(87,193,201,.16)';
    ctx.stroke();
    ctx.beginPath();trace(0,0,3,0,120);
    ctx.strokeStyle='rgba(94,242,192,.42)';ctx.stroke();
    for(let lon=0;lon<360;lon+=30)for(let lat=-60;lat<=60;lat+=15){
      const p=project(cam,{x:lon*unit,y:lat*unit});
      if(p.d<limit)ctx.fillText(lon+'° / '+(-lat)+'°',p.x+5,p.y-6);
    }
    // Fixed stars on the surface, uniformly distributed in area.
    for(let i=0;i<2400;i++){
      const p=project(cam,{x:(i*2.39996323% (2*Math.PI))*planet.R,y:Math.asin((i+.5)/1200-1)*planet.R});
      if(p.d>limit)continue;
      ctx.fillStyle=i%5?'#33516a':'#739caa';
      ctx.fillRect(p.x,p.y,i%5?1:1.6,i%5?1:1.6);
    }
    ctx.restore();
  }

  function hash2(ix, iy) {
    var h = (ix | 0) * 374761393 + (iy | 0) * 668265263;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function tiled(sx, sy, w, h, margin) {
    var out = [];
    for (var ox = -1; ox <= 1; ox++) {
      for (var oy = -1; oy <= 1; oy++) {
        var px = sx + ox * w;
        var py = sy + oy * h;
        if (px < -margin || px > margin * 0 + (margin + 1) * 0 + 1e9) { /* noop guard */ }
        out.push([px, py]);
      }
    }
    return out;
  }


  function screenPositions(x,y,cam,w,h,margin){
    const p=project(cam,{x,y});
    if(Math.abs(p.x)>w/2+margin||Math.abs(p.y)>h/2+margin)return [];
    return [[w/2+p.x,h/2+p.y]];
  }
  function drawStars(ctx, w, h, cam) {
    var x0 = cam.x - w / 2, y0 = cam.y - h / 2;
    var cx0 = Math.floor(x0 / STAR_CELL), cx1 = Math.floor((x0 + w) / STAR_CELL);
    var cy0 = Math.floor(y0 / STAR_CELL), cy1 = Math.floor((y0 + h) / STAR_CELL);
    for (var cx = cx0; cx <= cx1; cx++) {
      for (var cy = cy0; cy <= cy1; cy++) {
        for (var i = 0; i < 7; i++) {
          var rx = hash2(cx * 7 + i, cy * 13 + 1);
          var ry = hash2(cy * 11 + 3, cx * 17 + i);
          var wx = (cx + rx) * STAR_CELL;
          var wy = (cy + ry) * STAR_CELL;
          var pos = screenPositions(wx, wy, cam, w, h, 8);
          var s = 0.7 + hash2(cx + i, cy - i) * 1.7;
          var a = 0.20 + hash2(cx - i, cy + i) * 0.55;
          ctx.fillStyle = 'rgba(190,240,255,' + a.toFixed(2) + ')';
          for (var n = 0; n < pos.length; n++) ctx.fillRect(pos[n][0], pos[n][1], s, s);
        }
      }
    }
  }

  function drawGrid(ctx, w, h, cam) {
    var x0 = cam.x - w / 2, y0 = cam.y - h / 2;
    var sx = Math.floor(x0 / GRID) * GRID;
    var sy = Math.floor(y0 / GRID) * GRID;
    var x, y, px, py;

    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    for (x = sx; x <= x0 + w + GRID; x += GRID) {
      px = w / 2 + wrapDelta(x - cam.x);
      ctx.moveTo(px, 0); ctx.lineTo(px, h);
    }
    for (y = sy; y <= y0 + h + GRID; y += GRID) {
      py = h / 2 + wrapDelta(y - cam.y);
      ctx.moveTo(0, py); ctx.lineTo(w, py);
    }
    ctx.stroke();

    ctx.strokeStyle = COLORS.gridBold;
    ctx.beginPath();
    for (x = Math.floor(x0 / (GRID * 5)) * GRID * 5; x <= x0 + w + GRID * 5; x += GRID * 5) {
      px = w / 2 + wrapDelta(x - cam.x);
      ctx.moveTo(px, 0); ctx.lineTo(px, h);
    }
    for (y = Math.floor(y0 / (GRID * 5)) * GRID * 5; y <= y0 + h + GRID * 5; y += GRID * 5) {
      py = h / 2 + wrapDelta(y - cam.y);
      ctx.moveTo(0, py); ctx.lineTo(w, py);
    }
    ctx.stroke();

    ctx.fillStyle = COLORS.label;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (x = Math.floor(x0 / (GRID * 2)) * GRID * 2; x <= x0 + w + GRID * 2; x += GRID * 2) {
      px = w / 2 + wrapDelta(x - cam.x);
      for (y = Math.floor(y0 / (GRID * 2)) * GRID * 2; y <= y0 + h + GRID * 2; y += GRID * 2) {
        py = h / 2 + wrapDelta(y - cam.y);
        ctx.fillText(Math.round(wrap(x)) + ',' + Math.round(wrap(y)), px + 4, py - 4);
      }
    }
    ctx.restore();
  }

  function jetPath(ctx, size) {
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.72, size * 0.62);
    ctx.lineTo(-size * 0.34, 0);
    ctx.lineTo(-size * 0.72, -size * 0.62);
    ctx.closePath();
  }

  function drawTitan(ctx,x,y,a,tint,thrust){
    ctx.save();ctx.translate(x,y);ctx.rotate(a);
    ctx.strokeStyle=tint;ctx.lineWidth=1.5;ctx.lineJoin='round';
    function plate(fill,points){
      ctx.fillStyle=fill;ctx.beginPath();
      for(const [u,v] of points)ctx.lineTo(u,v);
      ctx.closePath();ctx.fill();ctx.stroke();
    }
    for(const side of [-1,1]){
      ctx.save();ctx.scale(1,side);
      if(thrust)plate('#ff8040',[[-13,6],[-25,9],[-13,12]]);
      plate('#152338',[[-15,5],[-13,15],[-7,18],[6,16],[11,8],[6,3]]);
      ctx.fillStyle='#324660';ctx.fillRect(2,9,16,6);ctx.strokeRect(2,9,16,6);
      ctx.fillStyle=tint;ctx.fillRect(16,8,4,8);
      ctx.fillStyle='#fff4bf';ctx.fillRect(18,10,2,4);
      ctx.restore();
    }
    plate('#233852',[[-17,-5],[-5,-10],[8,-7],[19,0],[8,7],[-5,10],[-17,5]]);
    plate('#ffce74',[[0,-4],[10,0],[0,4],[-5,0]]);
    ctx.restore();
  }

  function drawJet(ctx, x, y, a, size, color, thrust, glow) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    if (thrust) {
      var f = 0.7 + Math.random() * 0.6;
      ctx.beginPath();
      ctx.moveTo(-size * 0.4, size * 0.26);
      ctx.lineTo(-size * (0.9 + f), 0);
      ctx.lineTo(-size * 0.4, -size * 0.26);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,150,90,0.75)';
      ctx.fill();
    }
    ctx.shadowColor = color;
    ctx.shadowBlur = glow ? 18 : 8;
    ctx.fillStyle = color;
    jetPath(ctx, size);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(6,14,26,0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  function drawTrail(ctx, trail, cam, w, h, color) {
    if (!trail || trail.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    var prev = null;
    for (var i = 0; i < trail.length; i++) {
      var t = trail[i];

        const q=project(cam,t),px=w/2+q.x,py=h/2+q.y;
        if(!prev||Math.hypot(px-prev[0],py-prev[1])>160)ctx.moveTo(px,py);
        else ctx.lineTo(px,py);
      prev = [px, py];
    }
    ctx.globalAlpha = 0.35;
    ctx.stroke();
    ctx.restore();
  }

  function drawMissile(ctx, x, y, a, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-6, 3.2);
    ctx.lineTo(-6, -3.2);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    const tip = -12 - Math.random()*4;
    ctx.fillStyle = '#ff9249';
    ctx.beginPath();
    ctx.moveTo(-5, -2.4);
    ctx.lineTo(tip, 0);
    ctx.lineTo(-5, 2.4);
    ctx.fill();
    ctx.fillStyle = '#fff5c3';
    ctx.beginPath();
    ctx.moveTo(-5, -1.2);
    ctx.lineTo(-10, 0);
    ctx.lineTo(-5, 1.2);
    ctx.fill();
    ctx.restore();
  }

  function drawExplosion(ctx, ex, cam, w, h) {
    var t = clamp(ex.age / EXPLOSION_LIFE, 0, 1);
    var r = 12 + t * (ex.radius??SPLASH_RADIUS);
    var pos = screenPositions(ex.x, ex.y, cam, w, h, r + 20);
    ctx.save();
    for (var i = 0; i < pos.length; i++) {
      var px = pos[i][0], py = pos[i][1];
      var grad = ctx.createRadialGradient(px, py, 0, px, py, r);
      grad.addColorStop(0, 'rgba(255,240,190,' + (0.85 * (1 - t)).toFixed(3) + ')');
      grad.addColorStop(0.45, 'rgba(255,140,90,' + (0.5 * (1 - t)).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(255,90,70,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,190,140,' + (0.6 * (1 - t)).toFixed(3) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, r * 0.92, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function teamColor(snap, selfId, p) {
    if(p.boss)return '#ffb339';
    if (p.id === selfId) return COLORS.self;
    if (!snap.teams) return COLORS.enemy;
    var me = null;
    for (var i = 0; i < snap.planes.length; i++) if (snap.planes[i].id === selfId) { me = snap.planes[i]; break; }
    if (me && me.team === p.team) return COLORS.ally;
    return COLORS.enemy;
  }

  function drawPlane(ctx, snap, view, selfId, cam, w, h) {
    view.planes.forEach(function (r, id) {
      if (r.dead) return;
      var color = teamColor(snap, selfId,r);
      var trail = view.trails.get(id);
      var pos = screenPositions(r.x, r.y, cam, w, h, 60);
      for (var i = 0; i < pos.length; i++) {
        var px = pos[i][0], py = pos[i][1];
        drawTrail(ctx, trail, cam, w, h, color);
        if(r.grace>0)ring(ctx,px,py,28,'#ffdb85',r.grace/2);
        if(r.field>0)ring(ctx,px,py,r.boss?29:22,'#71deff',r.field/3);
        if(r.boss)drawTitan(ctx,px,py,heading(cam,r),color,thrusting(view,id));
        else drawJet(ctx, px, py, heading(cam,r), id === selfId ? 15 : 12, color, thrusting(view, id), id === selfId);

        var bw = r.boss?56:34;
        var frac = clamp(r.hp / (r.boss?15000:MAX_HP), 0, 1);
        ctx.fillStyle = 'rgba(6,16,28,0.75)';
        ctx.fillRect(px - bw / 2, py - (r.boss?36:26), bw, 4);
        ctx.fillStyle = frac > 0.5 ? COLORS.self : frac > 0.25 ? '#ffd166' : COLORS.enemy;
        ctx.fillRect(px - bw / 2, py - (r.boss?36:26), bw * frac, 4);

        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = id === selfId ? COLORS.self : 'rgba(210,240,255,0.8)';
        ctx.fillText(r.name + (r.bot && !r.boss ? ' [БОТ]' : ''), px, py - (r.boss?42:32));
        ctx.textAlign = 'left';
      }
    });
  }

  function thrusting(view, id) {
    var t = view.trails.get(id);
    return !!t && t.length > 1;
  }


  function missileColor(snap,selfId,m){
    if(m.owner<0)return faction(snap,selfId,snap.planets?.find(b=>b.bases.some(u=>u.id===m.owner)));
    const owner=snap.planes.find(p=>p.id===m.owner);
    return owner?teamColor(snap,selfId,owner):COLORS.enemy;
  }

  const terrainImages=new WeakMap();
  function drawGround(ctx,body,cam,x,y,scale){
    const g=body.ground;
    let cache=terrainImages.get(g);
    if(!cache || cache.revision!==g.revision){
      const tile=cache?.tile||document.createElement('canvas'),len=g.n*g.size;
      if(!cache)tile.width=tile.height=len;
      const previous=cache?.cells;
      const c=tile.getContext('2d'),mid=(g.n-1)/2;
      const hue=[214,19,265,165,334,193,35,245,177][(body.id-1)%9];
      for(let i=0;i<g.cells.length;i++){
        // Lighting depends only on local coordinates and four adjacent cells.
        if(previous && previous[i]===g.cells[i] && (!g.cells[i] ||
          (previous[i-1]===g.cells[i-1] && previous[i+1]===g.cells[i+1] &&
           previous[i-g.n]===g.cells[i-g.n] && previous[i+g.n]===g.cells[i+g.n])))continue;
        if(!g.cells[i]){
          if(previous)c.clearRect((i%g.n)*g.size,Math.floor(i/g.n)*g.size,g.size,g.size);
          continue;
        }
        const col=i%g.n,row=Math.floor(i/g.n),a=(col-mid)*g.size/body.r,b=(row-mid)*g.size/body.r;
        const light=Math.sqrt(Math.max(0,1-a*a-b*b))*.72-.42*a-.48*b;
        const noise=Math.sin(i*728.13+body.id)*4+Math.sin(17*b+3*Math.sin(a*3))*3;
        const rim=!g.cells[i-1]||!g.cells[i+1]||!g.cells[i-g.n]||!g.cells[i+g.n];
        c.fillStyle='hsl('+hue+',48%,'+Math.max(11,21+light*31+noise+(rim?12:0))+'%)';
        c.fillRect(col*g.size,row*g.size,g.size,g.size);
        c.fillStyle='rgba(8,15,30,.19)';
        c.fillRect(col*g.size,row*g.size,g.size,.7);
        c.fillRect(col*g.size,row*g.size,.7,g.size);
      }
      cache={tile,revision:g.revision,cells:g.cells.slice()};terrainImages.set(g,cache);
    }
    ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);
    ctx.rotate(heading(cam,{x:body.x,y:body.y,a:0}));
    ctx.drawImage(cache.tile,-cache.tile.width/2,-cache.tile.height/2);
    ctx.restore();
  }

  function faction(snap,id,b){
    return b?.team?teamColor(snap,id,{team:b.team}):'#cf93ff';
  }
  function ring(ctx,x,y,r,color,fraction=1){
    ctx.save();ctx.strokeStyle=color;ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
    ctx.globalAlpha=.09;ctx.fillStyle=color;ctx.fill();
    ctx.globalAlpha=.3;ctx.stroke();
    ctx.beginPath();ctx.arc(x,y,r,-Math.PI/2,Math.PI*(2*fraction-.5));
    ctx.globalAlpha=.95;ctx.stroke();ctx.restore();
  }
  function drawPlanets(ctx,snap,cam,w,h){
    for(const body of snap.planets||[]){
      if(body.dead)continue;
      const center=project(cam,body),r=body.r;
      const x=w/2+center.x,y=h/2+center.y;
      if(x< -r-185||x>w+r+185||y< -r-185||y>h+r+185)continue;
      drawGround(ctx,body,cam,x,y,1);
      const tint=faction(snap,cam.id,body);
      if(body.shield>0)ring(ctx,x,y,r+(body.margin||52),tint,body.shield/15);
      for(const b of body.bases){
        if(b.hp<=0)continue;
        const p=project(cam,b);
        ctx.save();ctx.translate(w/2+p.x,h/2+p.y);
        if(b.until>snap.time)ring(ctx,0,0,32,'#71deff');
        const outward=planet.relative(b,body).a+Math.PI;
        ctx.save();
        ctx.rotate(heading(cam,{...b,a:outward})+Math.PI/2);
        ctx.fillStyle='#152338';ctx.strokeStyle=tint;ctx.lineWidth=1.6;
        ctx.beginPath();ctx.moveTo(-26,6);ctx.lineTo(-26,-6);ctx.lineTo(-11,-6);
        ctx.lineTo(-6,-11);ctx.lineTo(6,-11);ctx.lineTo(11,-6);
        ctx.lineTo(26,-6);ctx.lineTo(26,6);ctx.lineTo(17,11);ctx.lineTo(-17,11);
        ctx.closePath();ctx.fill();ctx.stroke();
        for(const side of [-1,1]){
          const x=side*21;
          ctx.fillRect(x-4,-15,8,15);ctx.strokeRect(x-4,-15,8,15);
          ctx.fillStyle=tint;ctx.fillRect(x-4,-16,8,3);ctx.fillStyle='#152338';
        }
        ctx.beginPath();ctx.arc(0,0,5,0,Math.PI*2);ctx.fillStyle=tint;ctx.fill();
        ctx.restore();
        ctx.fillStyle='#130d24';ctx.fillRect(-18,-35,36,4);ctx.fillStyle=tint;ctx.fillRect(-18,-35,36*b.hp/20000,4);
        ctx.restore();
      }
    }
  }

  function drawMissiles(ctx, snap, view, cam, w, h, selfId) {
    for(const shot of snap.tracers||[]){
      const pos=project(cam,shot);
      ctx.save();ctx.translate(w/2+pos.x,h/2+pos.y);ctx.rotate(heading(cam,shot));
      ctx.fillStyle='#ff962d';ctx.fillRect(-21,-1,21,2);
      ctx.fillStyle='#fff9b8';ctx.fillRect(-8,-1.5,8,3);ctx.restore();
    }
    view.missiles.forEach(function (r, owner) {
      var color = r.kind==='planetary'?'#d890ff':missileColor(snap,selfId,r);
      var pos = screenPositions(r.x, r.y, cam, w, h, 40);
      for (var i = 0; i < pos.length; i++) drawMissile(ctx, pos[i][0], pos[i][1], heading(cam,r), color);
    });
  }

  function drawExplosions(ctx, view, cam, w, h) {
    for (var i = 0; i < view.explosions.length; i++) drawExplosion(ctx, view.explosions[i], cam, w, h);
  }

  /** rim pointer: filled triangle pointing outward, kept inside the rim */
  function drawRadarPointer(ctx, cx, cy, R, ang, color) {
    var rr = Math.max(4, R - 10);
    var s = 7;
    ctx.save();
    ctx.translate(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s * 0.72, s * 0.66);
    ctx.lineTo(-s * 0.72, -s * 0.66);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  function edgeArrows(ctx,w,h,snap,me,lock,touch){
    const occupied=[];
    for(const p of snap.planes){
      if(!p.hp||p.id===me.id)continue;
      const q=project(me,p);
      if(q.d<=RADAR_RANGE&&Math.abs(q.x)<w/2&&Math.abs(q.y)<h/2)continue;
      const dx=Math.cos(q.bearing),dy=Math.sin(q.bearing);
      const bottom=touch?Math.min(100,h*.24):16;
      let d=Math.min((w/2-16)/Math.abs(dx),(h/2-(dy>0?bottom:16))/Math.abs(dy));
      let x=w/2+dx*d,y=h/2+dy*d;
      // Keep converging indicators distinguishable without changing their bearing.
      while(d>42&&occupied.some(t=>Math.hypot(x-t.x,y-t.y)<19)){
        d-=19;x=w/2+dx*d;y=h/2+dy*d;
      }
      occupied.push({x,y});
      const color=lock?.id===p.id?(lock.fire?'#74ffac':'#ffce67'):teamColor(snap,me.id,p);
      ctx.save();ctx.translate(x,y);ctx.rotate(q.bearing);
      ctx.beginPath();ctx.moveTo(9,0);ctx.lineTo(-7,7);ctx.lineTo(-4,0);ctx.lineTo(-7,-7);ctx.closePath();
      ctx.strokeStyle='#04121e';ctx.lineWidth=3;ctx.stroke();ctx.fillStyle=color;ctx.fill();ctx.restore();
    }
  }

  function drawRadar(ctx, w, h, snap, view, selfId) {
    var R = w < 600 ? 62 : 92;
    var cx = w - R - 24;
    var cy = h - R - (w < 600 || (typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches) ? 128 : 24);
    var me = null;
    for (var i = 0; i < snap.planes.length; i++) if (snap.planes[i].id === selfId) { me = snap.planes[i]; break; }

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6,18,30,0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(94,242,192,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(94,242,192,0.18)';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.5, 0, Math.PI * 2);
    ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
    ctx.stroke();

    var sweep = (Date.now() / 900) % (Math.PI * 2);
    var g = ctx.createLinearGradient(cx, cy, cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    g.addColorStop(0, 'rgba(94,242,192,0.35)');
    g.addColorStop(1, 'rgba(94,242,192,0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    for(const b of snap.planets||[]){
      if(b.dead)continue;
      const p=project(me,b),scale=R/RADAR_RANGE;
      if(p.d>RADAR_RANGE+b.r)continue;
      drawGround(ctx,b,me,cx+p.x*scale,cy+p.y*scale,scale);
      for(const base of b.bases)if(base.hp>0){
        const q=project(me,base);ctx.fillStyle=faction(snap,selfId,b);ctx.fillRect(cx+q.x*scale-1.5,cy+q.y*scale-1.5,3,3);
      }
    }
    var rplanes = Array.isArray(snap.planes) ? snap.planes : [];
    for (var j = 0; j < rplanes.length; j++) {
      var p = rplanes[j];
      if (!(p.hp > 0)) continue;
      var mark = radarMark(me,p);
      var col = teamColor(snap, selfId, p);
      if(view.lock && view.lock.id===p.id){
        col=view.lock.fire?'#74ffac':'#ffce67';
        const r=mark.edge?R-10:R;
        ctx.strokeStyle=col;
        ctx.lineWidth=1.4;
        ctx.beginPath();ctx.arc(cx+mark.x*r,cy+mark.y*r,8,0,Math.PI*2);ctx.stroke();
      }
      if (mark.edge) {
        // distant live plane: outward pointer on the rim, coloured by team
        drawRadarPointer(ctx, cx, cy, R, Math.atan2(mark.y, mark.x), col);
      } else {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cx + mark.x * R, cy + mark.y * R, p.id === selfId ? 4 : 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    var rmissiles = Array.isArray(snap.missiles) ? snap.missiles : [];
    for (var m = 0; m < rmissiles.length; m++) {
      var ms = rmissiles[m];
      var mm = radarMark(me,ms);
      if (mm.edge) continue; // no distant missiles on the radar
      ctx.fillStyle = missileColor(snap,selfId,ms);
      ctx.fillRect(cx + mm.x * R - 1.5, cy + mm.y * R - 1.5, 3, 3);
    }
    ctx.restore();

    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(150,235,215,0.7)';
    ctx.textAlign = 'center';
    ctx.fillText('РАДАР ' + RADAR_RANGE, cx, cy + R + 14);
    ctx.textAlign = 'left';
  }

  // Target selection is read-only. Only controls can issue fire commands.
  // One solution per class. Keep the marker attached to a visible threat.
  function drawGunSight(ctx,w,h,cam,snap,id){
    const me=snap.planes.find(p=>p.id===id);
    if(!me?.hp)return;
    const course=heading(cam,me);
    const visible=p=>Math.abs(p.x)<w/2-9 && Math.abs(p.y)<h/2-9;
    ctx.save();ctx.translate(w/2,h/2);
    for(const missile of [false,true]){
      let best=null,score=Infinity;
      for(const q of missile?snap.missiles:snap.planes){
        if(missile){
          if(q.owner===id || missileColor(snap,id,q)===COLORS.ally)continue;
        }else if(!q.hp || q.grace>0 || (!q.boss && teamColor(snap,id,q)!==COLORS.enemy))continue;
        const now=project(cam,q);
        if(!visible(now))continue;
        const aim=window.VectorGunSight.lead(me,q,planet,snap);
        if(!aim)continue;
        const mark=project(cam,aim);
        const delta=Math.abs(Math.atan2(Math.sin(mark.bearing-course),Math.cos(mark.bearing-course)));
        if(!visible(mark)||delta>Math.PI/3||mark.d<18)continue;
        const rank=delta+mark.d/6000;
        if(rank>=score)continue;
        best={now,mark,aligned:mark.d*Math.sin(delta)<(missile?8:10)};
        score=rank;
      }
      if(!best)continue;
      const {now,mark,aligned}=best;
      ctx.strokeStyle=aligned?'#74ffac':'#ffd166';
      ctx.lineWidth=1;ctx.globalAlpha=.6;ctx.setLineDash([3,4]);
      ctx.beginPath();ctx.moveTo(now.x,now.y);ctx.lineTo(mark.x,mark.y);ctx.stroke();
      ctx.globalAlpha=1;ctx.setLineDash([]);ctx.lineWidth=1.6;
      ctx.beginPath();
      if(missile)ctx.rect(mark.x-6,mark.y-6,12,12);
      else ctx.arc(mark.x,mark.y,8,0,Math.PI*2);
      ctx.stroke();
      ctx.fillStyle=ctx.strokeStyle;ctx.fillRect(mark.x-1,mark.y-1,2,2);
      ctx.beginPath();ctx.moveTo(24*Math.cos(course),24*Math.sin(course));
      ctx.lineTo(54*Math.cos(course),54*Math.sin(course));ctx.stroke();
    }
    ctx.restore();
  }

  function drawSight(ctx,w,h,me,target,lock) {
    const pos = project(me,target);
    const straight = me.weapon === 'straight';
    const color = lock.fire ? '#74ffac' : '#ffce67';
    const cx=w/2, cy=h/2;
    ctx.save();
    ctx.translate(cx,cy);
    ctx.strokeStyle=color;
    ctx.fillStyle=color;
    ctx.lineWidth=1.8;
    const edge = Math.min(1,(cx-30)/Math.max(1,Math.abs(pos.x)),(cy-40)/Math.max(1,Math.abs(pos.y)));
    ctx.save();
    ctx.translate(pos.x*edge,pos.y*edge);
    if(edge===1){
      if(target.boss)ctx.scale(1.48,1.48);
      for(const x of [-1,1]) for(const y of [-1,1]){
        ctx.beginPath();ctx.moveTo(x*11,y*19);ctx.lineTo(x*19,y*19);ctx.lineTo(x*19,y*11);ctx.stroke();
      }
    } else {
      ctx.rotate(pos.bearing);
      ctx.beginPath();ctx.moveTo(-6,-8);ctx.lineTo(5,0);ctx.lineTo(-6,8);ctx.stroke();
    }
    ctx.restore();
    if(straight){
      const aim = project(me,lock.marker||lock.aim);
      const course = me.a - me.frame;
      const radius = aim.d;
      const x = radius*Math.cos(aim.bearing), y=radius*Math.sin(aim.bearing);
      // Draw the lead at its actual projected position.
      ctx.save();
      ctx.rotate(course);
      ctx.strokeStyle='#c9e6f4';
      ctx.lineWidth=1.4;
      ctx.beginPath();ctx.moveTo(radius-5,0);ctx.lineTo(radius+5,0);
      ctx.moveTo(radius,-5);ctx.lineTo(radius,5);ctx.stroke();
      ctx.restore();
      ctx.beginPath();ctx.moveTo(pos.x,pos.y);ctx.lineTo(x,y);ctx.setLineDash([3,5]);ctx.stroke();ctx.setLineDash([]);
      ctx.beginPath();ctx.moveTo(x,y-9);ctx.lineTo(x+9,y);ctx.lineTo(x,y+9);ctx.lineTo(x-9,y);ctx.closePath();ctx.stroke();
      if(lock.fire){
        ctx.font='bold 14px monospace';ctx.textAlign='center';
        ctx.fillStyle='#74ffac';ctx.fillRect(-54,-91,108,25);
        ctx.fillStyle='#051a21';ctx.fillText('ОГОНЬ',0,-74);
      }
    }
    ctx.restore();
  }

  function drawHud(ctx, w, h, snap, selfId, lock) {
    var me = null;
    for (var i = 0; i < snap.planes.length; i++) if (snap.planes[i].id === selfId) { me = snap.planes[i]; break; }
    ctx.save();
    ctx.fillStyle = 'rgba(6,18,30,0.72)';
    ctx.strokeStyle = 'rgba(94,242,192,0.35)';
    ctx.lineWidth = 1;
    roundRect(ctx, 16, 16, 250, lock ? 137 : 114, 10);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 13px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = COLORS.self;
    ctx.font='bold 11px ui-monospace, monospace';
    ctx.fillText('ОЧКИ '+(me?.score||0),28,37);
    ctx.fillStyle='#8cdcff';
    ctx.fillText('АССИСТЫ '+(me?.assists||0),95,37);
    ctx.fillStyle='#ff998c';
    ctx.fillText('СВОИХ '+(me?.teamKills||0),194,37);

    var hp = me ? clamp(me.hp / MAX_HP, 0, 1) : 0;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(28, 48, 200, 8);
    ctx.fillStyle = hp > 0.5 ? COLORS.self : hp > 0.25 ? '#ffd166' : COLORS.enemy;
    ctx.fillRect(28, 48, 200 * hp, 8);
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(210,240,255,0.8)';
    ctx.fillText('КОРПУС ' + (me ? Math.max(0, Math.round(me.hp)) : 0) + '/' + MAX_HP, 28, 72);
    ctx.fillStyle=COLORS.self;
    ctx.fillText('СКОРОСТЬ '+Math.round(me.speed)+' м/с',148,72);

    var ready = isReady(snap, selfId) && me.cooldown <= 0;
    var live = activeMissile(snap, selfId);
    var left = live && typeof live.remaining === 'number' && isFinite(live.remaining)
      ? Math.max(0, live.remaining) : null;
    ctx.fillStyle = ready ? COLORS.self : 'rgba(255,122,107,0.9)';
    const weapon = me.weapon==="planetary"?"ПЛАНЕТАРНАЯ":me.weapon === 'straight' ? 'КОРРЕКЦИЯ' : 'С НАВЕДЕНИЕМ';
    const status = !me.hp ? '—' : ready ? 'ГОТОВА' : !live ? 'ЗАРЯДКА ' + (Math.ceil(me.cooldown*10)/10).toFixed(1) + ' с' :
      (live.kind==='planetary'?'БУРОВАЯ':live.kind === 'straight' ? 'БЫСТРАЯ' : 'ПОДРЫВ') + ' ' + left.toFixed(1) + ' с';
    if(me.grace>0)ctx.fillStyle='#ffdb85';
    ctx.fillText(me.grace>0?'ЗАЩИТА · ОГОНЬ ЗАКРЫТ':'Q · ' + weapon, 28, 92);
    ctx.textAlign = 'right';
    ctx.fillText(me.grace>0?me.grace.toFixed(1)+' с':status, 251, 92);
    ctx.textAlign = 'left';

    ctx.fillStyle=me.recovery&&!me.field?'#93a9bf':'#71deff';
    ctx.fillText('F · ЩИТ',28,114);
    ctx.textAlign='right';
    ctx.fillText(me.field?'АКТИВЕН '+me.field.toFixed(1)+' с':me.recovery?'ЗАРЯДКА '+Math.ceil(me.recovery)+' с':'ГОТОВ',251,114);
    ctx.textAlign='left';
    if(lock){
      const target = snap.planes.find(p=>p.id===lock.id);
      ctx.fillStyle=lock.fire?'#74ffac':'#ffce67';
      ctx.fillText('ЦЕЛЬ  '+target.name.slice(0,10),28,136);
      ctx.textAlign='right';
      ctx.fillText(Math.round(project(me,target).d)+' м'+(lock.time?' · '+lock.time.toFixed(1)+' с':''),251,136);
      ctx.textAlign='left';
    }
    if (!me.hp) {
      ctx.font = 'bold 16px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = 'rgba(255,209,102,0.9)';
      ctx.textAlign = 'center';
      ctx.fillText('ВОЗРОЖДЕНИЕ…', w / 2, 40);
      ctx.textAlign = 'left';
    }
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ------------------------------------------------------------------ */
  /* menu backdrop + logo                                                */
  /* ------------------------------------------------------------------ */

  function drawBackdrop(ctx, w, h, t) {
    var g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#050b18');
    g.addColorStop(0.5, '#071427');
    g.addColorStop(1, '#04101f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    var cam = { x: (t * 22) % WORLD, y: (t * 14) % WORLD };
    ctx.save();
    ctx.globalAlpha = 0.55;
    drawStars(ctx, w, h, cam);
    ctx.globalAlpha = 0.5;
    drawGrid(ctx, w, h, cam);
    ctx.restore();

    for (var i = 0; i < 3; i++) {
      var a = t * (0.25 + i * 0.12) + i * 2.1;
      var px = w / 2 + Math.cos(a) * (180 + i * 90);
      var py = h / 2 + Math.sin(a * 1.3) * (110 + i * 60);
      drawJet(ctx, px, py, a + Math.PI / 2, 10, i === 1 ? COLORS.ally : COLORS.self, true, false);
    }
  }

  function drawLogo(ctx, w, h, t) {
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2, cy = h / 2;
    var pulse = 0.75 + Math.sin(t * 2.4) * 0.25;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(t * 0.8) * 0.12);
    ctx.shadowColor = COLORS.self;
    ctx.shadowBlur = 18 * pulse;
    ctx.fillStyle = COLORS.self;
    jetPath(ctx, Math.min(w, h) * 0.34);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(79,214,255,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(w, h) * 0.44, t % (Math.PI * 2), (t % (Math.PI * 2)) + Math.PI * 1.2);
    ctx.stroke();
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* game wiring                                                         */
  /* ------------------------------------------------------------------ */

  function createGame(env) {
    env = env || {};
    var doc = env.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    var win = env.window || (typeof window !== 'undefined' ? window : null);
    var raf = env.requestAnimationFrame ||
      (win && win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : null) ||
      (typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame : null);
    var caf = env.cancelAnimationFrame ||
      (win && win.cancelAnimationFrame ? win.cancelAnimationFrame.bind(win) : null) ||
      (typeof cancelAnimationFrame !== 'undefined' ? cancelAnimationFrame : null);
    var nowFn = env.now || (typeof performance !== 'undefined' && performance.now
      ? function () { return performance.now(); }
      : function () { return Date.now(); });

    function byId(id) { return doc.getElementById(id); }

    var bg = byId('bg');
    var logo = byId('logo');
    var panel = byId('panel');
    var stage = byId('stage');
    var canvas = byId('game');
    var errorBox = byId('error');
    var exitBtn = byId('exit');
    var touch = byId('touch');
    const scores=byId('scores'),results=byId('results'),statsBtn=byId('statsBtn');
    let statsKey='';
    function showScores(on){
      if(!scores||(!on && state.phase==='finished'))return;
      const end=state.snap?.finished;
      scores.classList.toggle('final',!!end);
      byId('scoreTitle').textContent=end?'ТИТАН УНИЧТОЖЕН':'Статистика боя';
      byId('finishBtn').hidden=byId('finalInfo').hidden=!end;
      if(end){
        const secs=Math.floor(end.time);
        byId('finalInfo').textContent='Бой '+Math.floor(secs/60)+' мин '+secs%60+' с'+
          (end.killer?' · Последний удар — '+end.killer:'');
      }
      scores.hidden=!on;
      if(on)refreshScores();
    }
    function refreshScores(){
      if(!scores||scores.hidden||!state.snap)return;
      const snap=state.snap;
      const key=JSON.stringify([state.id,snap.teams,snap.baseDamage,snap.planes.map(p=>[p.id,p.name,p.team,p.score,p.bossDamage,p.deaths,p.assists,p.teamKills,p.hp>0])]);
      if(key===statsKey)return;
      statsKey=key;
      results.replaceChildren();
      const groups=win.VectorMatch.groups({...snap,planes:snap.planes.filter(p=>!p.boss)});
      const boss=snap.planes.find(p=>p.boss);
      if(boss)groups.push({team:3,rows:[boss],total:boss.score});
      for(const group of groups){
        const bases=snap.baseDamage?.[group.team]||0;
        if(group.team){
          const tr=results.insertRow();tr.className='group';
          const th=doc.createElement('th');th.colSpan=6;
          th.style.setProperty('--team',group.team===3?'#ffb339':group.team===1?'var(--cyan)':'var(--coral)');
          th.textContent=group.team===3?'НЕЙТРАЛЬНЫЙ БОСС':group.team===1?'БИРЮЗА':'КОРАЛЛ';
          const total=doc.createElement('strong');total.textContent='СЧЁТ '+group.total+(group.team===3?'':' · УРОН '+(group.bossDamage+bases));
          th.append(total);tr.append(th);
        }
        for(const p of group.rows){
          const row=results.insertRow();
          if(p.id===state.id)row.classList.add('pilot');
          if(!p.hp)row.classList.add('down');
          for(const value of [p.name,p.score,p.deaths,p.assists,p.teamKills,p.boss?'—':p.bossDamage])row.insertCell().textContent=value;
          row.cells[0].title=p.name;
        }
        if(bases){
          const row=results.insertRow();
          for(const value of ['Базы','—','—','—','—',bases])row.insertCell().textContent=value;
        }
      }
    }
    if(statsBtn){
      statsBtn.addEventListener('pointerdown',e=>{
        e.preventDefault();statsBtn.setPointerCapture(e.pointerId);showScores(true);
      });
      for(const event of ['pointerup','pointercancel','lostpointercapture'])
        statsBtn.addEventListener(event,()=>showScores(false));
    }

    var state = {
      phase: 'menu',
      mode: 'menu',
      cfg: sanitizeConfig(readForm()),
      id: null,
      snap: null,
      view: createView(),
      keys: { left: false, right: false, thrust: false, brake: false, fire: false, switchWeapon: false, field:false, gun:false },
      world: null,
      arena: null,
      offlineRaf: null,
      offlineLast: 0,
      error: null,
      last: 0,
      t0: nowFn()
    };

    function readForm() {
      var nameEl = byId('name');
      var teamsEl = byId('teams');
      var teamEl = byId('team');
      var botsEl = byId('bots');
      return {
        name: nameEl ? nameEl.value : DEFAULTS.name,
        teams: teamsEl ? (teamsEl.checked !== false && teamsEl.value !== '0') : true,
        team: teamEl ? teamEl.value : DEFAULTS.team,
        bots: botsEl ? botsEl.value : DEFAULTS.bots
      };
    }

    function showError(msg) {
      state.error = String(msg == null ? '' : msg);
      if (errorBox) {
        errorBox.textContent = state.error;
        errorBox.classList.add('show');
      }
    }

    function clearError() {
      state.error = null;
      if (errorBox) {
        errorBox.textContent = '';
        errorBox.classList.remove('show');
      }
    }

    function getArena() {
      if (state.arena) return state.arena;
      var w = win || (typeof window !== 'undefined' ? window : null);
      var A = w && w.VectorArena;
      if (A && typeof A.create === 'function' && typeof A.join === 'function' &&
          typeof A.input === 'function' && typeof A.step === 'function' &&
          typeof A.snapshot === 'function') {
        state.arena = A;
      }
      return state.arena;
    }

    function safeSnapshot(A, world) {
      try { return A.snapshot(world); } catch (e) { return null; }
    }

    /** cancel the offline loop and release the world; never touches the network */
    function stopOffline() {
      if (state.offlineRaf != null && caf) {
        try { caf(state.offlineRaf); } catch (e) { /* ignore */ }
      }
      state.offlineRaf = null;
      state.world = null;
      state.offlineLast = 0;
      if (state.mode === 'offline') state.mode = 'menu';
    }

    function enterFlight() {
      if (exitBtn) exitBtn.classList.toggle('hidden', false);
      if (panel) panel.classList.add('hidden');
      if (stage) stage.classList.remove('hidden');
      if (touch && isTouch()) touch.classList.remove('hidden');
    }

    function enterMenu() {
      if (exitBtn) exitBtn.classList.add('hidden');
      if (panel) panel.classList.remove('hidden');
      if (stage) stage.classList.add('hidden');
      if (touch) touch.classList.add('hidden');
    }

    /** solo run: local arena.js world, at least one bot, zero network */
    function startOffline() {
      clearError();
      var A = getArena();
      if (!A) { showError('офлайн-режим недоступен'); return; }
      stopOffline();

      var cfg = sanitizeConfig(readForm());
      var bots = clamp(Math.floor(Number(cfg.bots)), 1, 9); // offline minimum: 1 bot
      var world = null;
      try {
        world = A.create(cfg.teams, bots);
      } catch (e) {
        showError('офлайн-режим недоступен');
        return;
      }
      var id = null;
      try { id = A.join(world, cfg.name, cfg.team); } catch (e) { id = null; }
      if (id == null) {
        try { A.leave && A.leave(world, id); } catch (e2) { /* ignore */ }
        showError('не удалось начать вылет');
        return;
      }

      state.cfg = cfg;
      state.mode = 'offline';
      state.phase = 'flight';
      world.defenses=window.VectorBases;
      world.sight=window.VectorSight;
      world.playerId=id;
      const titan=A.addBoss(world);
      world.defenses.populate(world);
      A.deployBoss(world,titan);
      state.world = world;
      state.id = id;
      state.view = createView();
      state.keys = { left: false, right: false, thrust: false, brake: false, fire: false, switchWeapon: false, field:false, gun:false };
      state.snap = safeSnapshot(A, world);
      state.offlineLast = nowFn();
      enterFlight();
      if (raf) state.offlineRaf = raf(offlineFrame);
    }

    function offlineFrame() {
      state.offlineRaf = null;
      if (state.mode !== 'offline' || !state.world || !state.arena) return;
      var A = state.arena;
      var t = nowFn();
      var dt = state.offlineLast ? clamp((t - state.offlineLast) / 1000, 0, 0.25) : 0.016;
      state.offlineLast = t;
      try {
        A.input(state.world, state.id, state.keys);
        A.step(state.world, dt);
        state.snap = A.snapshot(state.world);
      } catch (e) {
        stopOffline();
        state.phase = 'menu';
        state.snap = null;
        enterMenu();
        showError('офлайн-сбой');
        return;
      }
      stepView(state.view, state.snap, dt, state.id);
      drawFlight();
      if(state.snap.finished){
        state.phase='finished';
        showScores(true);
        return;
      }
      if (state.mode === 'offline' && state.world && raf) state.offlineRaf = raf(offlineFrame);
    }

    function drawFlight() {
      var g = fit(canvas);
      if (!g || !state.snap) return;
      var ctx = g.ctx, w = g.w, h = g.h;
      var cam = state.view.cam || { x: 0, y: 0 };
      var grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#040a15');
      grad.addColorStop(1, '#061224');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      drawSurface(ctx,w,h,cam);
      drawPlanets(ctx,state.snap,cam,w,h);
      drawExplosions(ctx, state.view, cam, w, h);
      drawPlane(ctx, state.snap, state.view, state.id, cam, w, h);
      drawMissiles(ctx, state.snap, state.view, cam, w, h, state.id);
      state.snap.viewport=state.world.viewport={w,h};
      const lock=window.VectorSight.solve(state.snap,state.id);
      state.view.lock=lock;
      if(touch)touch.classList.toggle('solution',!!lock?.fire);
      if(lock)drawSight(ctx,w,h,cam,state.snap.planes.find(p=>p.id===lock.id),lock);
      drawGunSight(ctx,w,h,cam,state.snap,state.id);
      drawHud(ctx,w,h,state.snap,state.id,lock);
      const boss=state.snap.planes.find(p=>p.boss);
      if(boss){
        ctx.save();ctx.fillStyle='#061524dd';ctx.fillRect(16,136,250,33);
        ctx.fillStyle='#ffb339';ctx.font='bold 12px monospace';ctx.textAlign='left';
        ctx.fillText('ТИТАН  '+boss.hp+' / 15000'+(boss.field?'  ЩИТ ×'+boss.charges:''),28,152);
        ctx.fillRect(28,158,225*boss.hp/15000,4);ctx.restore();
      }
      drawRadar(ctx, w, h, state.snap, state.view, state.id);
      edgeArrows(ctx,w,h,state.snap,cam,lock,isTouch());
      refreshScores();
    }

    function setKey(name, down) {
      if (!(name in state.keys)) return;
      if (state.keys[name] === down) return;
      state.keys[name] = down;
      // Preserve button edges even if a tap begins and ends between animation frames.
      if (state.world && state.phase === 'flight') state.arena.input(state.world, state.id, state.keys);
    }

    function exit() {
      state.phase='menu';
      showScores(false);
      stopOffline();
      state.mode = 'menu';
      state.snap = null;
      state.id = null;
      state.view = createView();
      enterMenu();
    }

    function isTouch() {
      if (!win) return false;
      return ('ontouchstart' in win) || (win.matchMedia && win.matchMedia('(pointer: coarse)').matches);
    }

    /* ---- events ---- */

    var form = byId('form');
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); startOffline(); });

    byId('finishBtn')?.addEventListener('click',exit);
    if (exitBtn) exitBtn.addEventListener('click', function () { exit(); });

    var teamsEl = byId('teams');
    var teamRow = byId('teamRow');
    function syncTeam() {
      if (!teamsEl || !teamRow) return;
      teamRow.classList.toggle('disabled', !teamsEl.checked);
    }
    if (teamsEl) teamsEl.addEventListener('change', syncTeam);
    syncTeam();

    if (win && win.addEventListener) {
      var KEYMAP = {
        ArrowLeft: 'left', KeyA: 'left', a: 'left',
        ArrowRight: 'right', KeyD: 'right', d: 'right',
        ArrowUp: 'thrust', KeyW: 'thrust', w: 'thrust',
        ArrowDown: 'brake', KeyS: 'brake', s: 'brake',
        KeyG:'gun', g:'gun', KeyF:'field', f:'field', KeyQ: 'switchWeapon', q: 'switchWeapon',
        Space: 'fire'
      };
      win.addEventListener('keydown', function (e) {
        if(e.key==='Tab' && state.phase==='flight' && !e.ctrlKey && !e.altKey){
          e.preventDefault();showScores(true);return;
        }
        var k = KEYMAP[e.code] || KEYMAP[e.key];
        if (!k) return;
        if (state.phase !== 'flight') return;
        e.preventDefault();
        if (!e.repeat) setKey(k, true);
      });
      win.addEventListener('keyup', function (e) {
        if(e.key==='Tab')showScores(false);
        var k = KEYMAP[e.code] || KEYMAP[e.key];
        if (!k) return;
        setKey(k, false);
      });
      win.addEventListener('blur', function () {
        showScores(false);
        state.keys = { left: false, right: false, thrust: false, brake: false, fire: false, switchWeapon: false, field:false, gun:false };
      });
    }

    if (touch) {
      var btns = touch.querySelectorAll('[data-key]');
      for (var bi = 0; bi < btns.length; bi++) {
        (function (btn) {
          var key = btn.getAttribute('data-key');
          var down = function (e) { e.preventDefault(); btn.setPointerCapture?.(e.pointerId); setKey(key, true); btn.classList.add('on'); };
          var up = function (e) { if (e) e.preventDefault(); setKey(key, false); btn.classList.remove('on'); };
          btn.addEventListener('pointerdown', down);
          btn.addEventListener('pointerup', up);
          btn.addEventListener('pointercancel', up);
          btn.addEventListener('lostpointercapture', up);
          btn.addEventListener('pointerleave', up);
        })(btns[bi]);
      }
    }

    /* ---- sizing ---- */

    function fit(cv) {
      if (!cv) return null;
      var dpr = (win && win.devicePixelRatio) || 1;
      var w = cv.clientWidth || (win ? win.innerWidth : 800);
      var h = cv.clientHeight || (win ? win.innerHeight : 600);
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      var ctx = cv.getContext ? cv.getContext('2d') : null;
      if (ctx && dpr !== 1) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return ctx ? { ctx: ctx, w: w, h: h } : null;
    }

    /* ---- main loop ---- */

    function frame() {
      var t = (nowFn() - state.t0) / 1000;
      var dt = state.last ? Math.min(0.25, t - state.last) : 0.016;
      state.last = t;

      if (state.phase === 'menu') {
        var b = fit(bg);
        if (b) drawBackdrop(b.ctx, b.w, b.h, t);
        var l = fit(logo);
        if (l) drawLogo(l.ctx, l.w, l.h, t);
      }
      if (raf) raf(frame);
    }

    if (raf) raf(frame);

    return {
      state: state,
      start: startOffline,
      startOffline: startOffline,
      stopOffline: stopOffline,
      exit: exit,
      setKey: setKey,
      showError: showError,
      clearError: clearError,
      readForm: readForm
    };
  }

  function boot(env) {
    return createGame(env);
  }

  return {
    WORLD: WORLD,
    HALF: HALF,
    RADAR_RANGE: RADAR_RANGE,
    MAX_HP: MAX_HP,
    NAME_MAX: NAME_MAX,
    DEFAULTS: DEFAULTS,
    wrap: wrap,
    wrapDelta: wrapDelta,
    clamp: clamp,
    project, heading, missileColor,
    radarMark: radarMark,
    isReady: isReady,
    missileReady: missileReady,
    createView: createView,
    stepView: stepView,
    createGame: createGame,
    boot: boot
  };
});



