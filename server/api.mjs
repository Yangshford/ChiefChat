import { createServer } from 'node:http'
import { EventEmitter } from 'node:events'
import { openStore, hash, check } from './store.mjs'
import { relay } from './queue.mjs'

export const limit=12*1024*1024
function imageType(b) {
  if(b.subarray(0,8).toString('hex')==='89504e470d0a1a0a') return 'image/png'
  if(b.subarray(0,3).toString('hex')==='ffd8ff') return 'image/jpeg'
  if(b.toString('latin1',0,4)==='RIFF' && b.toString('latin1',8,12)==='WEBP') return 'image/webp'
  return 'application/octet-stream'
}
async function parse(req,upload) {
  const type=req.headers['content-type']||''
  const multipart=upload && type.startsWith('multipart/form-data;')
  check(multipart || type.split(';')[0]==='application/json','仅接受 JSON 或附件表单',415)
  const cap=multipart?limit+65536:262144
  check(+req.headers['content-length']<=cap,'请求超过大小限制或缺少长度',413)
  const chunks=[]
  let n=0
  for await(const chunk of req) {
    n+=chunk.length
    check(n<=cap,'附件超过限制',413)
    chunks.push(chunk)
  }
  let p,file
  try {
    const buf=Buffer.concat(chunks)
    if(multipart) {
      const form=await new Response(buf,{headers:{'content-type':type}}).formData()
      p=JSON.parse(form.get('message'))
      const part=form.get('file')
      if(part instanceof File && form.getAll('file').length===1) {
        const name=part.name.replace(/[\x00-\x1f\x7f\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/g,'_').trim()
        const bytes=Buffer.from(await part.arrayBuffer())
        file={name,bytes,mime:imageType(bytes)}
      }
    } else p=JSON.parse(buf.toString())
  } catch { check(false,'无法解析请求') }
  check(p && typeof p==='object' && !Array.isArray(p))
  if(multipart) {
    check(file && file.name && file.name.length<=180 && !/^\.+$/.test(file.name),'文件名无效')
    check(file.bytes.length>0 && file.bytes.length<=limit,'每个附件须为 1 字节到 12 MiB',413)
  }
  return {p,file}
}

export function gateway({dir='./data',url='',origins=[],quota=2048}={}) {
  const store=openStore(dir)
  const events=new EventEmitter()
  events.setMaxListeners(0)
  const queue=relay(store,url,uid=>events.emit('user:'+uid))
  const timer=setInterval(()=>{
    try {store.due()} catch {console.error('处理定时接待任务失败')}
  },500)
  const uploads=new Set()
  const pace=new Map()
  const auth=req=>store.one('SELECT id FROM users WHERE digest=?',hash((req.headers.authorization||'').replace(/^Bearer /,'')))?.id
  function wait(uid,res,ms) {
    return new Promise(resolve=>{
      const finish=()=>{
        clearTimeout(t); events.off('user:'+uid,finish); res.off('close',finish); resolve()
      }
      const t=setTimeout(finish,ms)
      events.once('user:'+uid,finish)
      res.once('close',finish)
    })
  }
  const server=createServer({requestTimeout:90000,headersTimeout:15000},async(req,res)=>{
    const json=(obj,status=200)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(obj))
    }
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox")
    try {
      const origin=req.headers.origin
      if(origin) {
        check(!origins.length || origins.includes(origin),'当前 DSH 来源未获准访问',403)
        res.setHeader('Access-Control-Allow-Origin',origin)
        res.setHeader('Vary','Origin')
        res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type')
        res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS')
        res.setHeader('Access-Control-Max-Age','600')
      }
      if(req.method==='OPTIONS'){ res.writeHead(204);res.end();return }
      const {pathname:path,searchParams:q}=new URL(req.url,'http://localhost')
      if(req.method==='GET' && path==='/health') return json({ok:true,queue:queue.status()})
      const uid=auth(req)
      check(uid && req.headers.authorization?.startsWith('Bearer '),'接入码无效或已撤销',401)
      if(req.method==='GET' && path==='/v1/sync'){
        const since=Number(q.get('since')??-1)
        const deadline=Date.now()+20000
        // A late AMQP notice may describe a revision the caller already saw.
        // Re-read durable state before ending the poll, with one fixed deadline.
        while(since===store.account(uid).revision && Date.now()<deadline) {
          check(events.listenerCount('user:'+uid)<12,'同时连接数过多',429)
          await wait(uid,res,deadline-Date.now())
          if(res.destroyed) return
          check(auth(req)===uid,'接入码已失效',401)
        }
        if(since===store.account(uid).revision) return json({rev:since})
        return json(store.snapshot(uid))
      }
      const fileRoute=path.match(/^\/v1\/files\/(\d+)$/)
      if(req.method==='GET' && fileRoute) {
        const seq=Number(fileRoute[1])
        const m=store.one('SELECT room,mime FROM messages WHERE seq=? AND filename IS NOT NULL',seq)
        check(m,'附件不存在',404)
        store.member(uid,m.room)
        const {bytes}=store.one('SELECT bytes FROM files WHERE seq=?',seq)
        res.writeHead(200,{'Content-Type':m.mime,'Content-Disposition':'attachment','Content-Length':bytes.length})
        return res.end(bytes)
      }
      const route=path.match(/^\/v1\/rooms\/([a-f0-9-]+)\/(messages|control)$/)
      const id=route?.[1]
      if(id) store.member(uid,id)
      const message=route?.[2]==='messages'
      if(req.method==='GET' && message) {
        const before=Number(q.get('before')??Number.MAX_SAFE_INTEGER)
        check(Number.isSafeInteger(before) && before>0)
        return json(store.history(uid,id,before))
      }
      check(req.method==='POST' && (id || path==='/v1/rooms' || path==='/v1/chief'),'未知接口',404)
      const now=Date.now()
      const bucket=pace.get(uid)||[]
      const recent=bucket.filter(t=>now-t<60000)
      check(recent.length<180,'发送过于频繁，请稍后重试',429)
      recent.push(now); pace.set(uid,recent)
      const multipart=req.headers['content-type']?.startsWith('multipart/')
      if(multipart) {
        check(!uploads.has(uid)&&uploads.size<6,'同时上传过多，请稍后重试',429)
        uploads.add(uid)
      }
      try {
        const {p,file}=await parse(req,message)
        check(auth(req)===uid,'接入码已失效',401)
        const result=store.atomic(()=>{
          if(path==='/v1/rooms') return store.room(uid,p)
          if(path==='/v1/chief') return store.configure(uid,p)
          if(!message) return store.control(uid,id,p)
          if(file && !store.one('SELECT seq FROM messages WHERE sender=? AND client=?',uid,String(p.client))){
            const {used}=store.one('SELECT coalesce(sum(size),0) used FROM messages WHERE sender=?',uid)
            check(used+file.bytes.length<=quota*1024*1024,'个人附件额度已满',413)
          }
          return store.send(uid,id,p,file)
        })
        queue.tick()
        return json(result??{ok:true})
      } finally {if(multipart) uploads.delete(uid)}
    } catch(e) {
      if(res.destroyed || res.headersSent) return
      if(!e.status) console.error('请求处理失败',e.code??e.name)
      json({error:e.status?e.message:'服务处理失败'},e.status||500)
    }
  })
  return {server,store,queue,async close(){
    clearInterval(timer)
    const done=new Promise(resolve=>server.close(resolve))
    server.closeAllConnections()
    await queue.close()
    await done
    store.db.close()
  }}
}
