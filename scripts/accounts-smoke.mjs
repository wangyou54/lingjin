import { chromium } from 'playwright-core'
import { tmpdir } from 'node:os'
import { mkdtemp,rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { startServer } from '../server/index.mjs'
import { createMailer } from '../server/mailer.mjs'
const adminPassword=randomUUID()
const dataDir=await mkdtemp(join(tmpdir(),'xinggui-account-'))
const mail=createMailer({mode:'capture',dataDir})
const app=await startServer({adminPassword,port:0,multiUser:true,dataDir,mailer:mail})
const url='http://127.0.0.1:'+app.address().port
const browser=await chromium.launch({channel:'chrome',headless:true})
const p=await browser.newPage({viewport:{width:1366,height:820}})
p.setDefaultTimeout(10000)
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
const click=async name=>p.getByRole('button',{name,exact:true}).first().click()
const sessionClick=async name=>p.locator('.session').getByRole('button',{name,exact:true}).click()
async function openLogin(){
 await p.locator('.landing').waitFor()
 await p.getByRole('button',{name:'登录',exact:true}).click()
 await p.getByPlaceholder('邮箱',{exact:true}).waitFor()
}
const latestCode=email=>{
 const message=[...mail.messages].reverse().find(m=>m.to===email)
 return message?.text.match(/邮箱验证码为：(\d{6})/)?.[1]
}
async function account(username,register=true){
 const email=username==='测试写手甲'?'alice@example.org':'bob@example.org'
 if(register)await sessionClick('注册新账号')
 if(register&&process.env.PREVIEW&&username==='测试写手甲')await p.screenshot({path:'docs/register.png'})
 if(register)await p.getByPlaceholder('用户名').fill(username)
 await p.getByPlaceholder('邮箱',{exact:true}).fill(email)
 if(register){
  await sessionClick('发送验证码')
  await p.getByText(/验证码已发送至/).waitFor()
  await p.getByPlaceholder('邮箱验证码').fill(latestCode(email))
 }
 await p.locator('input[type=password]').first().fill(adminPassword)
 if(register)await p.getByPlaceholder('再次输入密码').fill(adminPassword)
 await sessionClick(register?'注册并登录':'登录')
 await p.locator('.shell .hero').waitFor()
 assert.equal(await p.locator('article.book').count(),0)
}
async function logout(){
 await p.locator('.avatar-menu').click()
 await click('退出登录')
 await openLogin()
}
try{
 const res=await fetch(url+'/api/admin/codes',{method:'POST',headers:{authorization:'Bearer '+adminPassword,'content-type':'application/json'},body:JSON.stringify({count:1,points:567,days:30})})
 const {codes}=await res.json()
 await p.goto(url)
 await p.locator('.landing').waitFor()
 assert.equal(await p.getByPlaceholder('邮箱',{exact:true}).count(),0)
 await openLogin()
 if(process.env.PREVIEW)await p.screenshot({path:'docs/login.png'})
 await account('测试写手甲')
 await p.locator('.vip').click()
 await p.getByLabel('兑换码',{exact:true}).fill(codes[0])
 await click('立即兑换')
 await p.getByText(/兑换成功/).waitFor()
 assert.equal(await p.locator('.balance').innerText(),'567')
 await logout()
 await account('测试写手乙')
 assert.equal(await p.locator('.balance').innerText(),'0')
 await p.locator('.vip').click()
 await p.getByLabel('兑换码',{exact:true}).fill(codes[0])
 await click('立即兑换')
 await p.getByText(/兑换码不存在或已使用/).waitFor()
 await logout()
 await account('测试写手甲',false)
 assert.equal(await p.locator('.balance').innerText(),'567')
 await p.goto(url+'/#/profile')
 await p.getByText('账号安全',{exact:true}).waitFor()
 await p.locator('.security').getByText('alice@example.org',{exact:true}).first().waitFor()
 await logout()
 const db=new DatabaseSync(join(dataDir,'xiaos.sqlite'))
 db.prepare("UPDATE account SET registerIp='203.0.113.76',loginIp='203.0.113.77' WHERE email=?").run('alice@example.org')
 db.close()
 await p.getByPlaceholder('邮箱',{exact:true}).fill('alice@example.org')
 await p.locator('input[type=password]').first().fill(adminPassword)
 await sessionClick('登录')
 await p.getByText(/检测到您的账号在异地登录/).waitFor()
 await p.getByPlaceholder('邮箱验证码').fill(latestCode('alice@example.org'))
 await sessionClick('验证并登录')
 await p.locator('.shell').getByText('开始创作',{exact:true}).waitFor()
 await logout()
 await sessionClick('忘记密码？')
 if(process.env.PREVIEW)await p.screenshot({path:'docs/reset-password.png'})
 await p.getByPlaceholder('邮箱',{exact:true}).fill('alice@example.org')
 await sessionClick('发送验证码')
 await p.getByText(/若该邮箱已绑定/).waitFor()
 await p.getByPlaceholder('邮箱验证码').fill(latestCode('alice@example.org'))
 const fresh=randomUUID()
 await p.getByPlaceholder('新密码（8 至 128 位）').fill(fresh)
 await p.getByPlaceholder('再次输入密码').fill(fresh)
 await sessionClick('重置密码')
 await p.getByText(/密码已重置/).waitFor()
 await p.getByPlaceholder('密码',{exact:true}).fill(fresh)
 await sessionClick('登录')
 await p.locator('.shell').waitFor()
 assert.deepEqual(errors,[])
 console.log('✓ 忘记密码 → 邮箱重置 → 使用新密码重新登录')
 console.log('✓ 邮箱验证码注册、邮箱登录退出、兑换码核销、积分隔离、账户恢复和异地登录邮箱验证界面')
} catch(e){
 console.log(errors,await p.locator('body').innerText().catch(()=>''))
 throw e
} finally{
 await browser.close()
 await new Promise(resolve=>app.close(resolve))
 await rm(dataDir,{recursive:true,force:true,maxRetries:4})
}
