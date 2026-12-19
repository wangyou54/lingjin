import {startServer} from '../server/index.mjs'
import {createServer} from 'vite'
await startServer({port:8787})
const vite=await createServer()
await vite.listen()
vite.printUrls()
