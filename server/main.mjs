import { gateway } from './api.mjs'
const app=gateway({
  dir:process.env.DATA_DIR || './data',
  url:process.env.AMQP_URL || '',
  origins:(process.env.DSH_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean),
  quota:Number(process.env.QUOTA_MIB||2048)
})
const port=Number(process.env.PORT||8787)
app.server.listen(port,process.env.HOST||'127.0.0.1',()=>console.log('ChiefChat listening on port',port))
let stopping=false
for(const event of ['SIGTERM','SIGINT']) process.on(event,async()=>{
  if(stopping) return
  stopping=true
  await app.close()
})
