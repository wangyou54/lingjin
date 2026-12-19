import {ensure,integer,string} from './core.mjs'

function version(value){
 const v=string(value,'版本号',17)
 ensure(/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(v),'版本号请使用三段数字，例如 1.2.0')
 return v
}
function compare(a,b){
 const x=a.version.split('.').map(Number),y=b.version.split('.').map(Number)
 return y[0]-x[0]||y[1]-x[1]||y[2]-x[2]
}
function download(value){
 const raw=string(value,'下载地址',2048)
 const url=URL.parse(raw)
 ensure(url&&url.protocol==='https:'&&!url.username&&!url.password&&!/[\r\n]/.test(raw),'请使用不含账号密码的 HTTPS 下载地址')
 return url.href
}

export class Desktop {
 constructor(store){
  this.store=store
  this.db=store.db
  this.streams=new Set()
  this.db.exec(`
   CREATE TABLE IF NOT EXISTS desktopReleases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,version TEXT UNIQUE NOT NULL,title TEXT NOT NULL,
    notes TEXT NOT NULL,url TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('draft','published','withdrawn')),
    publishedAt TEXT,updatedAt TEXT NOT NULL
   ) STRICT;
   CREATE TABLE IF NOT EXISTS desktopAccounts (
    userId INTEGER PRIMARY KEY REFERENCES account(id), version TEXT NOT NULL,lastSeen TEXT NOT NULL
   ) STRICT;
  `)
 }
 list(){
  const releases=this.db.prepare("SELECT id,version,title,notes,url,publishedAt FROM desktopReleases WHERE status='published'").all().sort(compare)
  return {releases}
 }
 dashboard(){
  return {
   releases:this.db.prepare('SELECT * FROM desktopReleases ORDER BY updatedAt DESC,id DESC').all(),
   clients:this.db.prepare('SELECT userId,username,version,lastSeen FROM desktopAccounts JOIN account ON account.id=userId ORDER BY lastSeen DESC').all(),
   latest:this.list().releases[0]?.version||null
  }
 }
 seen(store,value){
  this.db.prepare(`INSERT INTO desktopAccounts VALUES(?,?,?) ON CONFLICT(userId)
    DO UPDATE SET version=excluded.version,lastSeen=excluded.lastSeen`).run(store.userId,version(value),new Date().toISOString())
  return {ok:true}
 }
 manage(input,ip){
  const {action,id}=input
  const labels={save:'保存版本草稿',publish:'发布桌面版本',withdraw:'撤回桌面版本',remove:'删除版本草稿'}
  ensure(Object.hasOwn(labels,action),'无效操作')
  this.store.transaction(()=>{
   const at=new Date().toISOString()
   const prior=id==null?null:this.db.prepare('SELECT * FROM desktopReleases WHERE id=?').get(integer(id,'版本编号',1,Number.MAX_SAFE_INTEGER))
   if(id!=null)ensure(prior,'版本不存在',404)
   if(prior)ensure(input.updatedAt===prior.updatedAt,'版本已被修改，请刷新页面后重试',409)
   let v=prior?.version
   if(action==='save'){
    ensure(!prior||prior.status==='draft','仅可编辑草稿',409)
    v=version(input.version)
    const args=[v,string(input.title,'更新标题',80),string(input.notes,'更新日志',8000),download(input.url),at]
    ensure(!this.db.prepare('SELECT 1 FROM desktopReleases WHERE version=? AND id<>?').get(v,id??0),'该版本号已存在',409)
    if(prior)this.db.prepare('UPDATE desktopReleases SET version=?,title=?,notes=?,url=?,updatedAt=? WHERE id=?').run(...args,id)
    else this.db.prepare("INSERT INTO desktopReleases(version,title,notes,url,updatedAt,status) VALUES(?,?,?,?,?,'draft')").run(...args)
   }else if(action==='remove'){
    ensure(prior?.status==='draft','仅可删除草稿',409)
    this.db.prepare('DELETE FROM desktopReleases WHERE id=?').run(id)
   }else if(action==='publish'){
    ensure(prior&&prior.status!=='published','版本已发布或不存在',409)
    const latest=this.list().releases[0]
    ensure(!latest||compare(prior,latest)<0,'推送的版本号必须高于当前发布版本',409)
    this.db.prepare("UPDATE desktopReleases SET status='published',publishedAt=?,updatedAt=? WHERE id=?").run(at,at,id)
   }else{
    ensure(prior?.status==='published','只能撤回已发布的版本',409)
    this.db.prepare("UPDATE desktopReleases SET status='withdrawn',updatedAt=? WHERE id=?").run(at,id)
   }
   this.store.event(labels[action],ip,'Windows x64 · '+v,null)
  })
  if(action==='publish'||action==='withdraw'){
   for(const stream of this.streams)stream.write('data: changed\n\n')
  }
  return this.dashboard()
 }
 subscribe(req,res,auth){
  const userId=auth.userStore(req).userId
  ensure(this.streams.size<1000,'连接繁忙，请稍后重试',429)
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'})
  res.write('retry: 30000\ndata: ready\n\n')
  this.streams.add(res)
  const keepAlive=setInterval(()=>{
   if(auth.session(req)?.id!==userId||res.writableNeedDrain)return res.end()
   res.write(': ping\n\n')
  },25000)
  res.once('close',()=>{clearInterval(keepAlive);this.streams.delete(res)})
 }
}
