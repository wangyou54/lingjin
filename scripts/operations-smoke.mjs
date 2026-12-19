import {chromium} from 'playwright-core'
import {startServer} from '../server/index.mjs'
import {createMailer} from '../server/mailer.mjs'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
const dataDir=await mkdtemp(join(tmpdir(),'xinggui-ops-'))
const adminPassword=randomUUID()
const mail=createMailer({mode:'capture',dataDir})
const server=await startServer({port:0,dataDir,adminPassword,origin:'',mailer:mail})
const baseURL='http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({channel:'chrome',headless:true})
const p=await browser.newPage({baseURL,viewport:{width:1440,height:900}})
const writer=await browser.newPage({baseURL})
const errors=[]
for(const page of [p,writer]){
 page.setDefaultTimeout(8000)
 page.on('pageerror',e=>errors.push(e.message))
}
const click=name=>p.getByRole('button',{name,exact:true}).first().click()
try{
 const email='ops@example.org'
 const sent=await writer.request.post('/api/auth/email-code',{data:{email}})
 assert.equal(sent.status(),200)
 const code=[...mail.messages].reverse().find(m=>m.to===email).text.match(/邮箱验证码为：(\d{6})/)[1]
 const r=await writer.request.post('/api/auth/register',{data:{username:'运营验收',email,code,password:randomUUID()}})
 assert.equal(r.status(),200)
 await writer.goto('/#/profile')
 await writer.getByText('账号安全',{exact:true}).waitFor()
 await writer.getByText(/当前 IP.*127.0.0.1/).waitFor()
 await writer.getByText(email,{exact:true}).first().waitFor()
 await p.goto('/#/admin')
 await p.locator('#xa-password').fill(adminPassword)
 await click('登录')
 await p.locator('tbody').getByText('运营验收',{exact:true}).waitFor()
 await p.getByRole('searchbox').fill('127.0.0.1')
 await click('管理')
 await click('调整会员')
 await p.getByPlaceholder('填写原因以便后续核查').fill('会员补偿')
 await click('确认调整会员')
 await p.locator('tbody').getByText(/到期/).waitFor()
 await click('管理')
 await click('停用账户')
 await p.getByPlaceholder('填写原因以便后续核查').fill('审核')
 await click('确认停用账户')
 await p.locator('td').getByText('已停用',{exact:true}).waitFor()
 assert.equal((await writer.request.get('/api/account')).status(),401)
 await click('管理')
 await click('恢复账户')
 await p.getByPlaceholder('填写原因以便后续核查').fill('复核')
 await click('确认恢复账户')
 await p.locator('td').getByText('正常',{exact:true}).waitFor()
 await click('积分')
 await p.getByText('调整积分',{exact:true}).waitFor()
 await click('安全日志')
 await p.getByText('会员补偿',{exact:false}).waitFor()
 await p.getByText('管理登录',{exact:true}).waitFor()
 assert.deepEqual(errors,[])
 console.log('✓ 个人中心 IP、用户管理、IP 搜索、会员补偿、停用与恢复、积分入口、安全日志')
}finally{
 await browser.close()
 await new Promise(resolve=>server.close(resolve))
 await rm(dataDir,{recursive:true,force:true})
}
