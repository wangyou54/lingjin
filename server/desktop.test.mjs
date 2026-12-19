import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {startServer} from './index.mjs'

test('桌面版本权限、地址校验、并发编辑、数字版本排序、撤回和持久化',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'xinggui-desktop-'))
 const options={port:0,dataDir,adminPassword:randomUUID(),origin:''}
 let server=await startServer(options)
 const close=()=>new Promise(resolve=>server.close(resolve))
 t.after(async()=>{await close();await rm(dataDir,{recursive:true,force:true})})
 async function call(path,body,status=200,admin=false){
  const headers={'Content-Type':'application/json'}
  if(admin)headers.Authorization='Bearer '+options.adminPassword
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)})
  const data=await r.json()
  assert.equal(r.status,status,JSON.stringify(data))
  return data
 }
 const save=(input,status)=>call('admin/desktop',input,status,true)
 const list=async()=> (await call('desktop/releases')).releases.map(r=>r.version)
 const draft={action:'save',title:'更新',notes:'更新日志',version:'1.9.0',url:'https://example.org/download'}
 await call('admin/desktop',undefined,401)
 await call('admin/desktop',draft,401)
 await call('desktop/seen',{version:'1.0.0'},401)
 for(const url of ['http://example.org/','javascript:void(0)','https://u:p@example.org'])await save({...draft,url},400)
 for(const version of ['1.1','-1.0.5','01.02.03','1.2.0-beta'])await save({...draft,version},400)
 const first=(await save(draft)).releases[0]
 await save(draft,409)
 assert.deepEqual(await list(),[])
 await save({...first,action:'publish',updatedAt:'old'},409)
 await save({...first,action:'publish'})
 const next=(await save({...draft,version:'1.10.0'})).releases.find(r=>r.status==='draft')
 const published=(await save({...next,action:'publish'})).releases.find(r=>r.id===next.id)
 assert.deepEqual(await list(),['1.10.0','1.9.0'])
 await save({...published,action:'save'},409)
 const older=(await save({...draft,version:'1.2.0'})).releases.find(r=>r.status==='draft')
 await save({...older,action:'publish'},409)
 await save({...older,action:'remove'})
 await close()
 server=await startServer(options)
 assert.deepEqual(await list(),['1.10.0','1.9.0'])
 await save({...published,action:'withdraw'})
 assert.deepEqual(await list(),['1.9.0'])
 const log=await call('admin/events',undefined,200,true)
 assert.ok(log.events.some(e=>e.action==='撤回桌面版本'))
})
