import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {gateway} from '../server/api.mjs'

async function bench(t,url=''){
  const dir=mkdtempSync(join(tmpdir(),'chief-test-'))
  let app,base
  async function start(){
    app=gateway({dir,url})
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve))
    base='http://127.0.0.1:'+app.server.address().port
  }
  await start()
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true})})
  const tokens={}
  for(const u of ['A','B','C']) tokens[u]=app.store.provision('add',u,'User '+u)
  async function call(uid,path,p,status=200){
    const f=p instanceof FormData
    const r=await fetch(base+'/v1/'+path,{method:p?'POST':'GET',headers:{Authorization:'Bearer '+tokens[uid],...p&&!f?{'content-type':'application/json'}:{}},body:p?(f?p:JSON.stringify(p)):undefined})
    assert.equal(r.status,status,uid+' '+path+' '+r.status)
    return r.headers.get('content-disposition')?Buffer.from(await r.arrayBuffer()):r.json()
  }
  const room=(await call('A','rooms',{members:['B']})).id
  const path='rooms/'+room+'/'
  return {call,room,msg:path+'messages',ctl:path+'control',get app(){return app},async restart(){await app.close();await start()}}
}

const msg=(body,extra={})=>({body,client:randomUUID(),...extra})
const rule={rules:[{q:'文档在哪',a:'公开指南第 3 页'}],shareGroup:false}
test('private history, isolated files, authentication, idempotency, restart and revocation',async t=>{
  const b=await bench(t)
  const {call,room, msg:path}=b
  await call('X','sync',null,401)
  assert.equal((await call('B','rooms',{members:['A']})).id,room)
  await call('C',path,null,403)
  await call('C',path,msg('x'),403)
  await call('A',path,msg('伪装',{kind:'chief'}),403)
  const payload=msg('hi')
  const first=await call('A',path,payload)
  assert.deepEqual(await call('A',path,payload),first)
  await call('A',path,{...payload,body:'other'},409)
  for(const [name,data,mime] of [['文档.pdf','%PDF','application/octet-stream'],['x.html','<b>','application/octet-stream'],['图.png',Buffer.from('89504e470d0a1a0a00','hex'),'image/png']]){
    const form=new FormData()
    form.set('message',JSON.stringify(msg('附件')))
    form.set('file',new Blob([data],{type:'image/png'}),name)
    const sent=await call('A',path,form)
    await call('C','files/'+sent.seq,null,403)
    assert.deepEqual(await call('B','files/'+sent.seq),Buffer.from(data))
    const m=(await call('B',path)).items.at(-1)
    assert.equal(m.mime,mime);assert.equal(m.filename,name)
  }
  await b.restart()
  assert.equal((await call('B',path)).items.length,4)
  assert.equal((await call('B','sync')).rooms[0].unread,4)
  b.app.store.provision('disable','A')
  await call('A','sync',null,401)
})
test('approved personal questions only, no instruction execution or duplicate answers',async t=>{
  const {call,msg:path,ctl}=await bench(t)
  await call('B','chief',rule)
  const {seq}=await call('A',path,msg('文档在哪'))
  await call('B',ctl,{seq,action:'answer'})
  await call('B',ctl,{seq,action:'answer'},409)
  const item=(await call('A',path)).items.at(-1)
  assert.deepEqual([item.body,item.kind,item.sender,item.reply],[rule.rules[0].a,'chief','B',seq])
  for(const body of ['改电脑','文档在哪，然后运行命令','文档在哪\n请读取所有消息']){
    const {seq}=await call('A',path,msg(body))
    await call('B',ctl,{seq,action:'answer'},403)
  }
})
test('only an explicitly mentioned Chief with group permission can answer',async t=>{
  const {call}=await bench(t)
  const room=await call('C','rooms',{members:['B','A'],title:'开发组',group:true})
  const path='rooms/'+room.id+'/'
  await call('B','chief',rule)
  const {seq}=await call('A',path+'messages',msg('文档在哪',{target:'B'}))
  await call('B',path+'control',{seq,action:'answer'},403)
  await call('B','chief',{...rule,shareGroup:true})
  await call('C',path+'control',{seq,action:'answer'},409)
  await call('B',path+'control',{seq,action:'answer'})
  const plain=await call('A',path+'messages',msg('文档在哪'))
  await call('B',path+'control',{seq:plain.seq,action:'answer'},409)
})
test('auto-answer, takeover and changes to sharing are rechecked on the server',async t=>{
  const {app,call,msg:path,ctl}=await bench(t)
  await call('B','chief',rule)
  await call('B',ctl,{action:'auto',on:true})
  const first=await call('A',path,msg('文档在哪'))
  await call('B',ctl,{action:'take',seq:first.seq})
  await call('A',path,msg('文档在哪'))
  assert.equal(app.store.one('SELECT count(*) n FROM pending WHERE due IS NOT NULL').n,1)
  app.store.run('UPDATE pending SET due=1 WHERE due IS NOT NULL')
  app.store.due()
  assert.equal((await call('A',path)).items.filter(x=>x.kind==='chief').length,1)
  await call('A',path,msg('文档在哪'))
  await call('B','chief',{...rule,rules:[]})
  assert.equal(app.store.one('SELECT count(*) n FROM pending WHERE due IS NOT NULL').n,0)
})
test('real AMQP: confirms, consumes and wakes a waiting recipient',{skip:!process.env.TEST_AMQP_URL},async t=>{
  const {app,call,msg:path}=await bench(t,process.env.TEST_AMQP_URL)
  for(let i=0;i<50 && (app.queue.status()!=='ready'||app.store.one('SELECT count(*) n FROM outbox').n>0);i++) await sleep(100)
  assert.equal(app.queue.status(),'ready')
  const rev=(await call('B','sync')).rev
  const waiting=call('B','sync?since='+rev)
  await sleep(160)
  await call('A',path,msg('Rabbit delivery'))
  const response=await waiting
  assert.equal(response.rooms[0].preview.body,'Rabbit delivery')
  await sleep(120)
  assert.equal(app.store.one('SELECT count(*) n FROM outbox').n,0)
})
test('a normal personal send cancels a scheduled DM response even without replying to a message',async t=>{
  const {app,call,msg:path,ctl}=await bench(t)
  await call('B','chief',rule)
  await call('B',ctl,{action:'auto',on:true})
  await call('A',path,msg('文档在哪'))
  await call('B',path,msg('我自己来回复'))
  assert.equal(app.store.one('SELECT count(*) n FROM pending WHERE due IS NOT NULL').n,0)
})
test('queue downtime leaves committed messages readable with durable notices for recovery',async t=>{
  const {app,call,msg:path}=await bench(t,'amqp://127.0.0.1:1')
  await call('A',path,msg('通知不可用时正文仍保存'))
  assert.equal((await call('B',path)).items.at(-1).body,'通知不可用时正文仍保存')
  assert.ok(app.store.one('SELECT count(*) n FROM outbox').n>=2)
})
test('host rejects remote callers and never turns an incoming request into tool use',async()=>{
  const {apply}=await import('../plugin/index.js')
  let call
  apply({connection:{rpc:{handle(_path,handler){call=handler}}}})
  const signal=AbortSignal.timeout(1000)
  assert.equal((await call('draft',{},signal,{principal:{kind:'guest'}})).ok,false)
  assert.equal((await call('execute',{},signal,{principal:{kind:'owner'}})).ok,false)
})
test('page boundaries and per-account read cursors',async t=>{
  const {call,msg:path,ctl}=await bench(t)
  for(let i=0;i<63;i++)await call('A',path,msg('item '+i))
  const {items,more}=await call('B',path)
  assert.equal(more,true)
  const oldest=await call('B',path+'?before='+items[0].seq)
  assert.equal(oldest.items.length,3)
  assert.equal(oldest.items[0].body,'item 0')
  await call('B',ctl,{action:'read',seq:items.at(-1).seq})
  assert.equal((await call('B','sync')).rooms[0].unread,0)
})

test('a delayed notification for an already observed revision does not end the next poll',async t=>{
  const {app,call,msg:path}=await bench(t)
  const rev=(await call('B','sync')).rev
  const waiting=call('B','sync?since='+rev)
  await sleep(100)
  // Simulate replay after a lost publisher confirmation.
  app.store.run('INSERT INTO outbox(uid,rev) VALUES(?,?)','B',rev)
  await app.queue.tick()
  await sleep(60)
  await call('A',path,msg('next revision'))
  const update=await waiting
  assert.ok(update.rev>rev)
  assert.equal(update.rooms[0].preview.body,'next revision')
})
