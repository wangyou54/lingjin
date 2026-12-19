import {chromium} from 'playwright-core'
import {zipSync,strToU8} from 'fflate'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {startServer} from '../server/index.mjs'

const temp=await mkdtemp(join(tmpdir(),'xinggui-imports-'))
const doc=zipSync({'word/document.xml':strToU8(
  '<d:document xmlns:d="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><d:body>'+
  '<d:p><d:r><d:t>第一章 海</d:t></d:r></d:p><d:p><d:r><d:t>天蓝。</d:t><d:br/><d:t>海蓝。</d:t></d:r></d:p>'+
  '<d:p><d:r><d:t>第二章 河</d:t></d:r></d:p><d:p><d:r><d:t>水</d:t><d:tab/><d:t>深。</d:t></d:r></d:p>'+
  '</d:body></d:document>')})
const body='第一章 海\n天蓝。\n第二章 河\n水深。'
const chapters=[['第一章 海','天蓝。'],['第二章 河','水深。']]
const examples=[
 ['UTF8.txt',Buffer.from('我的前言。\r\n第一章 秋\r\n　　叶落。\r\n\r\n第一章讲的是从前的故事。\r\n第二章 冬\r\n雪。'),[['序章','我的前言。'],['第一章 秋','　　叶落。\n\n第一章讲的是从前的故事。'],['第二章 冬','雪。']]],
 ['GB18030.txt',Buffer.from('b5dad2bbd5c220baa30accecc0b6a1a30ab5dab6fed5c220bad30acbaec9eea1a3','hex'),chapters],
 ['UTF16LE.txt',Buffer.from('\ufeff'+body,'utf16le'),chapters],
 ['UTF16BE.txt',Buffer.from('\ufeff'+body,'utf16le').swap16(),chapters],
 ['Markdown.md',Buffer.from('## 秋\n~~~\n# 备注\n~~~\n\n## 冬 ##\n白雪。'),[['秋','~~~\n# 备注\n~~~'],['冬','白雪。']]],
 ['Word.docx',Buffer.from(doc),[['第一章 海','天蓝。\n海蓝。'],['第二章 河','水\t深。']]]
]
let server,browser
try{
 const staticDir=join(temp,'dist')
 const {build}=await import('vite')
 await build({logLevel:'error',build:{outDir:staticDir,emptyOutDir:false}})
 server=await startServer({port:0,dataDir:join(temp,'data'),staticDir,adminPassword:randomUUID(),multiUser:false,origin:''})
 const origin='http://127.0.0.1:'+server.address().port
 browser=await chromium.launch({channel:'chrome',headless:true})
 const page=await browser.newPage({acceptDownloads:true})
 page.setDefaultTimeout(9000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto(origin)
 await page.getByText('开始创作',{exact:true}).waitFor()
 const dialog=page.getByRole('dialog')
 const importBook=async(name,buffer,count)=>{
   await page.getByRole('button',{name:'导入作品',exact:true}).click()
   await dialog.locator('input[accept*=".txt"]').setInputFiles({name,buffer,mimeType:'application/octet-stream'})
   await dialog.getByText('识别到 '+count+' 个章节',{exact:false}).waitFor()
   await dialog.getByRole('button',{name:'导入并写作'}).click()
   await page.getByTestId('manuscript-text').waitFor()
   return (await (await fetch(origin+'/api/books')).json()).books[0]
 }
 for(const [name,bytes,expected] of examples){
   const b=await importBook(name,bytes,expected.length)
   assert.deepEqual(b.chapters.map(c=>[c.title,c.content]),expected)
   console.log('✓ '+name)
   if(name==='Word.docx'){
     const download=page.waitForEvent('download')
     await page.getByTitle('导出',{exact:true}).click()
     await page.getByText('完整备份 · JSON').click()
     const backup=await readFile(await (await download).path())
     await page.getByTitle('返回书架',{exact:true}).click()
     const copy=await importBook('备份.json',backup,expected.length)
     assert.notEqual(copy.id,b.id)
     assert.deepEqual(copy.chapters,b.chapters)
     assert.deepEqual(copy.notes,JSON.parse(new TextDecoder().decode(backup)).notes)
     console.log('✓ JSON 备份导出与副本导入')
   }
   await page.getByTitle('返回书架',{exact:true}).click()
 }
 assert.deepEqual(errors,[])
}finally{
 await browser?.close()
 if(server)await new Promise(resolve=>server.close(resolve))
 await rm(temp,{recursive:true,force:true,maxRetries:4})
}
