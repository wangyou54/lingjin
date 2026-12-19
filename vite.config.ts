import {defineConfig} from "vite"
import vue from '@vitejs/plugin-vue'
export default defineConfig({
 plugins:[vue()],
 server:{host:'127.0.0.1',fs:{deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/.data/**','**/.test*/**','**/channels.key','**/admin-password.txt','**/*.sqlite*']},proxy:{'/api':{target:'http://127.0.0.1:8787',changeOrigin:false}}}
})
