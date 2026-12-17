import { openStore } from './store.mjs'
const [action,id,name]=process.argv.slice(2)
const store=openStore(process.env.DATA_DIR||'./data')
try {
  if(action==='list') console.table(store.all('SELECT id,name,digest IS NOT NULL active FROM users'))
  else if(['add','rotate','disable'].includes(action)){
    const code=store.provision(action,id,name)
    if(code) console.log('仅本次显示。请通过私密渠道交给本人。\n'+code)
    else console.log('已停用该账号。')
  } else throw Error('用法: add <工号> <姓名> | rotate <工号> | disable <工号> | list')
} catch(e){ console.error(e.message); process.exitCode=1 }
finally{store.db.close()}
