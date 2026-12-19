import {readFileSync} from 'node:fs'
import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'

// 应用版本号来自 package.json；编译期注入 __APP_VERSION__，供写作端判断是否有新版本。
function readAppVersion(){
 try{
  const pkg=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')) as {version?:unknown}
  return typeof pkg.version==='string'&&pkg.version.trim()?pkg.version.trim():'0.0.0'
 }catch{
  return '0.0.0'
 }
}
const appVersion=readAppVersion()

export default defineConfig({
 plugins:[vue()],
 define:{__APP_VERSION__:JSON.stringify(appVersion)},
 server:{host:'127.0.0.1',fs:{deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/.data/**','**/.test*/**','**/channels.key','**/admin-password.txt','**/*.sqlite*']},proxy:{'/api':{target:'http://127.0.0.1:8787',changeOrigin:false}}}
})
