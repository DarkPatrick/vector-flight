'use strict'
// Parse only scripts loaded by the game. Never execute the code being indexed.
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
if (!process.execArgv.includes('--expose-internals')) {
  execFileSync(process.execPath, ['--expose-internals', __filename, ...process.argv.slice(2)], {stdio:'inherit'})
  process.exit(0)
}
const { parse } = require('internal/deps/acorn/acorn/dist/acorn')
const staged=process.argv.includes('--staged')
const source=file=>staged ? execFileSync('git',['show',':'+file],{maxBuffer:8*1024*1024}) : fs.readFileSync(file)
const read=file=>source(file).toString('utf8').replace(/\r\n/g,'\n')
const sha = text => createHash('sha256').update(text).digest('hex').slice(0,12)
const scripts = [...read('index.html').matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(m=>m[1])
if (!scripts.length || scripts.some(f=>!/^([a-z][\w-]*\.js)$/i.test(f) || (!staged && fs.lstatSync(f).isSymbolicLink())))
  throw Error('Review the list of game scripts')
const graph = {version:1,project:'vector-flight',root:'.',
  repo:{url:'https://github.com/DarkPatrick/vector-flight',commit:'main',prefix:''},
  nodes:[],edges:[],unsettled:[],files:[],skipped:[],warnings:[]}
const nodes = new Map(), pending = []
const aliases = { A:'arena', arena:'arena', 'state.arena':'arena', 'world.defenses':'bases',
  'world.sight':'sight', matchRules:'match', shields:'fields', rounds:'ordnance' }
for (const file of scripts) {
  const mod=file.slice(0,-3), text=read(file)
  graph.files.push({file,sha:sha(source(file))})
  const ast=parse(text,{ecmaVersion:'latest',locations:true})
  const raw=n=>text.slice(n.start,n.end)
  function visit(n,owner,parent) {
    if (!n?.type) return
    const name=n.type==='FunctionDeclaration'?n.id.name:
      (parent?.type==='VariableDeclarator' && parent.init===n &&
        ['FunctionExpression','ArrowFunctionExpression'].includes(n.type))?parent.id.name:null
    if(name){
      const id=(owner||mod)+'.'+name
      if(nodes.has(id)) throw Error('Ambiguous function: '+id)
      const src=raw(n)
      const entry={id,name,kind:'function',file,line:n.loc.start.line,end:n.loc.end.line,
        src,sha:sha(src),tables:[],doc:'',top_level_refs:[]}
      graph.nodes.push(entry)
      nodes.set(id,entry)
      owner=id
    }
    function record(expr,kind) {
      const path=raw(expr).replaceAll('?.','.')
      const dot=path.lastIndexOf('.')
      let target
      if(dot>=0){
        const obj=path.slice(0,dot)
        const moduleName=(mod==='client'&&obj==='planet')?'arena':
          /^(win|window)\.Vector\w+$/.test(obj)?obj.split('Vector')[1].toLowerCase():
          Object.hasOwn(aliases,obj)?aliases[obj]:obj
        if(!scripts.includes(moduleName+'.js'))return
        target=moduleName+path.slice(dot)
      } else if(expr.type!=='Identifier')return
      pending.push({mod,owner,target,path,kind,line:expr.loc.start.line})
    }
    if(n.type==='CallExpression'){
      record(n.callee,'call')
      for(const arg of n.arguments)if(arg.type==='Identifier')record(arg,'ref')
    }
    for(const child of Object.values(n)){
      if(Array.isArray(child))for(const item of child)visit(item,owner,n)
      else if(child?.type)visit(child,owner,n)
    }
  }
  visit(ast,null,null)
}
const edges=new Map()
for(const {mod,owner:from,target,path,line,kind} of pending){
  let to=target
  if(!to){
    let scope=from||mod
    while(scope){
      if(nodes.has(scope+'.'+path)){to=scope+'.'+path;break}
      scope=scope.includes('.')?scope.slice(0,scope.lastIndexOf('.')):''
    }
  }
  if(!nodes.has(to)||from===to)continue
  if(!from){nodes.get(to).top_level_refs.push({file:mod+'.js',line});continue}
  const key=[from,to,kind].join(':')
  if(!edges.has(key))edges.set(key,{from,to,kind,lines:[]})
  const lines=edges.get(key).lines
  if(!lines.includes(line))lines.push(line)
}
graph.edges=[...edges.values()]
if(process.argv[2]==='--graph'){
  fs.writeFileSync(process.argv[3],JSON.stringify(graph,null,2))
  process.exit(0)
}

// Keep the skill's generated interface. Replace only the JSON payload.
// Description hashes represent human review and must never be auto-stamped.
const overlay=JSON.parse(read('docs/overlay.json'))
const {title,headline,intro,blocks,sources,flow,data_links,limits}=overlay
const blockIds=new Set([...blocks,...sources].map(b=>b.id))
const layout=new Set()
for(const b of [...blocks,...sources]){
  const slot=b.row+':'+b.col
  if(layout.has(slot)||b.col<1||b.col>4||b.row<1||b.title.length>18||b.subtitle.length>24)
    throw Error('Invalid map layout: '+b.id)
  layout.add(slot)
}
for(const edge of flow)if(!blockIds.has(edge.from)||!blockIds.has(edge.to))throw Error('Unknown block')
function block(id){
  const rule=overlay.assign.find(r=>r.match.some(pattern=>
    new RegExp('^'+pattern.replaceAll('.','\\.').replaceAll('*','.*')+'$').test(id)))
  if(!rule||!blockIds.has(rule.block))throw Error('Assign a block in docs/overlay.json: '+id)
  return rule.block
}
function anchor(id,entry){
  const n=nodes.get(id),offset=n?.src.indexOf(entry.anchor)
  if(!n||!entry.anchor||offset<0)throw Error('Repair anchor: '+id+' / '+entry.anchor)
  return n.line+n.src.slice(0,offset).split('\n').length-1
}
for(const id of Object.keys(overlay.descriptions))if(!nodes.has(id))throw Error('Missing function: '+id)
if(overlay.settled.length)throw Error('Unresolved calls require a review')
const page={root:null,repo:graph.repo,nodes:graph.nodes.map(n=>{
  const d=overlay.descriptions[n.id]
  return {...n,block:block(n.id),description:d?.text||'',stale:!!d && d.sha!==n.sha}
}),edges:graph.edges.map(e=>({...e,by:'parser'})),calls:[],
scenarios:overlay.scenarios.map(s=>({...s,steps:s.steps.map(t=>({...t,
  line:anchor(t.at,t),stale:t.sha!==nodes.get(t.at).sha}))})),
skipped:[],warnings:[],title,headline,intro,blocks,sources,flow,data_links,limits}
for(const link of overlay.links){
  const {from,to,why}=link
  if(!nodes.has(to))throw Error('Missing target: '+to)
  if(!page.edges.some(e=>e.from===from&&e.to===to))
    page.edges.push({from,to,lines:[anchor(from,link)],why,stale:link.sha!==nodes.get(from).sha,kind:'call',by:'agent'})
}
const stale=new Set(page.nodes.filter(n=>n.stale).map(n=>n.id))
for(const s of page.scenarios)for(const step of s.steps)if(step.stale)stale.add(step.at)
if(stale.size)console.warn('Review descriptions and steps:',...stale)
const output='docs/map.html',html=read(output)
const tag=/<script type="application\/json" id="data">([\s\S]*?)<\/script>/
const existing=html.match(tag)
if(!existing)throw Error('Restore the generated map template from Git')
const payload=JSON.stringify(page).replaceAll('<','\\u003c')
const next=html.replace(tag,()=>'<script type="application/json" id="data">'+payload+'</script>')
if(process.argv.includes('--check')){
  if(!require('node:util').isDeepStrictEqual(JSON.parse(existing[1]),page))throw Error('Refresh docs/map.html with node tools/map.cjs')
}else if(html!==next)fs.writeFileSync(output,next)
console.log(page.nodes.length+' functions, '+page.edges.length+' links, '+page.scenarios.length+' scenarios')
