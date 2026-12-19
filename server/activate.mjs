import {readFileSync, openSync, renameSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {snapshot} from './backup.mjs'
import {startServer} from './index.mjs'

process.chdir('/opt/xinggui')
const origin=readFileSync('site.url','utf8').trim()
const pid=Number(readFileSync('app.pid','utf8'))
if(!Number.isSafeInteger(pid)||pid<2||!readFileSync('/proc/'+pid+'/cmdline','utf8').split('\0').includes('server/index.mjs'))throw Error('进程信息不匹配')
await snapshot('data')
const probe=await startServer({port:0,origin,dataDir:'data'})
await new Promise(resolve=>probe.close(resolve))
process.kill(pid,'SIGTERM')
for(let i=0;i<60;i++){
 try{process.kill(pid,0)}catch{break}
 await sleep(100)
}
const fd=openSync('app.log','a',0o600)
const child=spawn('sh',['server/start.sh'],{detached:true,stdio:['ignore',fd,fd]})
child.unref()
await sleep(1600)
const res=await fetch('http://127.0.0.1:8787/api/session')
if(res.status!==403)throw Error('来源检查未通过')
renameSync('dist/index.next','dist/index.html')
console.log('activated',child.pid)
