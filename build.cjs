const fs=require('node:fs')
let html=fs.readFileSync('index.html','utf8')
html=html.replace(/<script src="([a-z]+\.js)"><\/script>/g,(_,src)=>
 '<script>\n'+fs.readFileSync(src,'utf8')+'\n</script>')
fs.writeFileSync('vector-offline.html',html)
