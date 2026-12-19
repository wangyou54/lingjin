import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {startServer} from '../server/index.mjs'

const dataDir=await mkdtemp(join(tmpdir(),'xinggui-atelier-'))
const server=await startServer({port:0,dataDir,multiUser:false,origin:''})
const baseURL='http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({channel:'chrome',headless:true})
const page=await browser.newPage({baseURL})
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
page.setDefaultTimeout(7000)
const button=name=>page.getByRole('button',{name,exact:true})
const click=name=>button(name).click()
const original='月光，，很冷。'
const old={
 id:'old',title:'渡口',genre:'奇幻',intro:'一条河',author:'渡客',cover:'',updatedAt:Date.now(),
 chapters:[{id:'chapter',title:'第一章',content:original}],
 notes:{人物卡片:'沉舟 | 船夫 | 守着渡口',大纲:'渡河。','章纲@chapter':'等船'},
 studio:{
  agents:[{id:'inspire',name:'编辑',role:'编辑文稿',color:'#fff'}],
  rooms:{inspire:[{id:'before',kind:'reply',speaker:'编辑',content:'此前的对话'}]},
  archived:[{id:'archived',title:'旧章节',content:'旧正文'}],mapUrl:''
 }
}
try{
 const init=await page.request.put('/api/books/old',{data:old,headers:{origin:baseURL}})
 assert.ok(init.ok(),await init.text())
 await page.route('**/api/models',r=>r.fulfill({json:{models:[{id:'test',name:'test',kind:'chat',rate:1}]}}))
 await page.route('**/api/chat',r=>r.fulfill({json:{text:'月光，很冷。',cost:1,points:0}}))
 await page.goto('/#/write/old')
 await page.locator('.pilot').waitFor()
 await page.locator('.network circle').first().waitFor()
 if(process.env.PREVIEW)await page.screenshot({path:'.test-ui/pilot.png'})
 await click('情节编排')
 await click('新建情节卡')
 await page.getByPlaceholder('这场戏发生了什么？').fill('客人上船')
 await page.getByPlaceholder('人物动机、冲突和结果…').fill('船夫被认出。')
 await click('保存卡片')
 await click('伏笔追踪')
 await page.getByPlaceholder('写下线索、埋设章节和计划回收的时机').fill('旧船票')
 await click('添加伏笔')
 await page.locator('.thread').click()
 await page.locator('.thread.done').waitFor()
 await click('章节正文')
 const body=page.getByTestId('manuscript-text')
 assert.equal(await body.inputValue(),original)
 await click('版本记录')
 await click('保存当前章版本')
 await page.keyboard.press('Escape')
 await body.press('Control+a')
 await page.getByRole('toolbar',{name:'选段工具'}).waitFor()
 await click('纠错')
 await page.getByText('此前的对话',{exact:true}).waitFor()
 await button('预览写入').last().click()
 assert.equal(await body.inputValue(),original)
 await click('替换选段')
 assert.equal(await body.inputValue(),'月光，很冷。')
 await page.locator('.sync').filter({hasText:'已保存'}).waitFor()
 await page.reload()
 assert.equal(await body.inputValue(),'月光，很冷。')
 await click('版本记录')
 await page.locator('.history button').filter({hasText:'AI 写入前'}).first().click()
 await click('恢复此版本')
 assert.equal(await body.inputValue(),original)
 await page.keyboard.press('Control+s')
 await page.locator('.sync').filter({hasText:'已保存'}).waitFor()
 const result=await (await page.request.get('/api/books')).json()
 const book=result.books.find(b=>b.id==='old')
 assert.deepEqual(book.chapters,old.chapters)
 for(const [k,v] of Object.entries(old.notes))assert.equal(book.notes[k],v)
 assert.deepEqual(book.studio.archived,old.studio.archived)
 assert.deepEqual(book.studio.rooms.inspire[0],old.studio.rooms.inspire[0])
 assert.equal(book.studio.editions.length,3)
 assert.equal(book.studio.scenes[0].chapterId,'chapter')
 assert.equal(book.studio.scenes[0].body,'船夫被认出。')
 assert.equal(book.notes.伏笔,'[已回收] 旧船票')
 await page.goto('/#/create/old')
 await page.locator('.pilot').waitFor()
 const prompts=[]
 await page.route('**/api/chat',route=>{
  prompts.push(route.request().postDataJSON().messages.at(-1).content)
  return route.fulfill({json:{text:'推演结果'+prompts.length,cost:1,points:0}})
 })
 await click('自动推演')
 await click('开始推演')
 await page.getByText('推演结果3',{exact:true}).waitFor()
 assert.equal(prompts.length,3)
 assert.ok(prompts[2].includes('推演结果1')&&prompts[2].includes('推演结果2'))
 assert.equal(await body.inputValue(),original)
 await body.fill('推演过程中作者新写的文字')
 await click('预览写入')
 await click('插入正文')
 await page.getByText(/原文已变动/).waitFor()
 assert.equal(await body.inputValue(),'推演过程中作者新写的文字')
 await page.locator('.notice button').click()
 await page.setViewportSize({width:390,height:844})
 await click('显示目录')
 await page.locator('.catalog .create').click()
 await body.waitFor()
 await body.fill('新章节')
 await page.getByRole('button',{name:'打开助手'}).click()
 await click('记忆')
 await page.getByPlaceholder('记录人物状态、事件、未解线索…').fill('船靠岸了')
 await page.locator('.inspector .compact').click()
 await page.locator('.sync').filter({hasText:'已保存'}).waitFor()
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await page.reload()
 assert.equal(await body.inputValue(),'新章节')
 assert.deepEqual(errors,[])
 console.log('✓ 旧链接和作品数据、情节卡、伏笔、选段纠错、手动备份、刷新及版本恢复')
}finally{
 await browser.close()
 await new Promise(resolve=>server.close(resolve))
 await rm(dataDir,{recursive:true,force:true})
}
