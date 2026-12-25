const {execFileSync}=require('node:child_process')
for(const f of ['arena.test.js','planet.test.js','timing.test.js'])execFileSync(process.execPath,[f],{stdio:'inherit'})
