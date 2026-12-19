import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {startServer} from './index.mjs'
import {RegistrationMail,smtp} from './mail.mjs'

test('注册须验证邮箱，错误回滚、限频、禁止重放、登录兼容',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'xinggui-mail-'))
 let code
 const server=await startServer({port:0,dataDir,origin:'',sendMail:async(to,value)=>{
   assert.equal(to,'author@example.com')
   code=value
 }})
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dataDir,{recursive:true,force:true})})
 async function call(path,body,status=200){
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
   method:body?'POST':'GET',headers:{'content-type':'application/json'},body:JSON.stringify(body)
  })
  const data=await r.json()
  assert.equal(r.status,status,JSON.stringify(data))
  return data
 }
 const email='Author@example.com'
 const user={username:'作者一',password:'test-only-access'}
 assert.equal((await call('session')).verifyEmail,true)
 await call('auth/register',user,400)
 assert.deepEqual(await call('auth/code',{email}),{ok:true})
 assert.match(code,/^\d{6}$/)
 await call('auth/code',{email:email.toLowerCase()},429)
 await call('auth/register',{...user,email,code:'abc'},400)
 await call('auth/register',{...user,email,code})
 await call('auth/register',{...user,username:'作者二',email,code},400)
 await call('auth/login',user)
})

test('验证码过期、尝试次数、重复绑定与发信错误',async()=>{
 assert.throws(()=>smtp({SMTP_HOST:'mail.example.com'}))
 const db=new DatabaseSync(':memory:')
 db.exec('CREATE TABLE account(id INTEGER PRIMARY KEY); INSERT INTO account VALUES(1),(2)')
 let now=0,code
 const email='test@example.com'
 const mail=new RegistrationMail(db,async(_,c)=>{code=c},()=>now)
 await assert.rejects(mail.issue(email+'\nCc: bad@example.com'))
 await mail.issue(email)
 for(let i=0;i<5;i++)assert.throws(()=>mail.verify({email,code:'bad'},1))
 assert.throws(()=>mail.verify({email,code},1))
 now+=60000
 await mail.issue(email)
 now+=300000
 assert.throws(()=>mail.verify({email,code},1))
 await mail.issue(email)
 mail.verify({email,code},1)
 await assert.rejects(mail.issue(email))
 now+=60000
 await mail.issue(email)
 assert.throws(()=>mail.verify({email,code},2),/已注册/)
 const failed=new RegistrationMail(db,async()=>{throw Error('secret')})
 await assert.rejects(failed.issue(email),/发送失败/)
 db.close()
})
