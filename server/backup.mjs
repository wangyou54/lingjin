import { DatabaseSync, backup } from 'node:sqlite'
import { mkdir, readdir, unlink, rename, chmod } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export async function snapshot(dataDir){
  const dir=join(dataDir,'snapshots')
  await mkdir(dir,{recursive:true,mode:0o700})
  const name=new Date().toISOString().slice(0,10)+'.sqlite'
  const files=(await readdir(dir)).filter(f=>/^\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort()
  if(!files.includes(name)){
    const pending=join(dir,name+'.pending')
    const db=new DatabaseSync(join(dataDir,'xiaos.sqlite'),{readOnly:true})
    try{await backup(db,pending)}finally{db.close()}
    await chmod(pending,0o600)
    const reader=new DatabaseSync(pending,{readOnly:true})
    try{
      if(reader.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('快照未通过检查')
    }finally{reader.close()}
    await rename(pending,join(dir,name))
    files.push(name)
  }
  for(const old of files.sort().slice(0,-7))await unlink(join(dir,old))
  return name
}
if(import.meta.main)console.log(await snapshot(resolve(process.env.XIAOS_DATA_DIR||'.data')))
