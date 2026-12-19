import { chromium } from 'playwright-core'
import { tmpdir } from 'node:os'
import { mkdtemp,rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { startServer } from '../server/index.mjs'
const adminPassword=randomUUID()
const dataDir=await mkdtemp(join(tmpdir(),'xinggui-account-'))
const app=await startServer({adminPassword,port:0,multiUser:true,dataDir})
const url='http://127.0.0.1:'+app.address().port
const browser=await chromium.launch({channel:'chrome',headless:true})
const p=await browser.newPage({viewport:{width:1366,height:820}})
p.setDefaultTimeout(10000)
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
const click=async name=>p.getByRole('button',{name,exact:true}).first().click()
async function account(username,register=true){
 await click(register?'免费注册':'登录')
 await p.getByPlaceholder('用户名').fill(username)
 await p.locator('input[type=password]').first().fill(adminPassword)
 if(register)await p.getByPlaceholder('再次输入密码').fill(adminPassword)
 await p.locator('dialog[open]').getByRole('button',{name:register?'注册并登录':'登录',exact:true}).click()
 await p.locator('.shell').getByText('开始创作',{exact:true}).waitFor()
 assert.equal(await p.locator('article.book').count(),0)
}
async function logout(){
 await p.locator('.avatar-menu').click()
 await click('退出登录')
 await p.getByRole('button',{name:'免费注册'}).waitFor()
}
try{
 const res=await fetch(url+'/api/admin/codes',{method:'POST',headers:{authorization:'Bearer '+adminPassword,'content-type':'application/json'},body:JSON.stringify({count:1,points:567,days:30})})
 const {codes}=await res.json()
 await p.goto(url)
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
 assert.deepEqual(errors,[])
 console.log('✓ 多账户注册、登录退出、兑换码核销、积分隔离和账户恢复')
} catch(e){
 console.log(errors,await p.locator('body').innerText().catch(()=>''))
 throw e
} finally{
 await browser.close()
 await new Promise(resolve=>app.close(resolve))
 await rm(dataDir,{recursive:true,force:true,maxRetries:4})
}
