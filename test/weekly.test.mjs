import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {studio} from '../plugin/studio.js'
import {periodFor,suggestions} from '../plugin/weekly.js'
import {statements} from '../plugin/sources.js'
import {markdownDraft} from '../plugin/src/selection.js'

const when=+new Date(2026,11,16,10)
const monday=+new Date(2026,11,14)
const text='以后请先给结论再列原因'
const message=(content,time)=>({type:'user/message',time,data:{source:{kind:'user'},content}})
async function fixture(t){
  const folder=await mkdtemp(join(tmpdir(),'cc-week-'))
  t.after(()=>rm(folder,{recursive:true,force:true}))
  const data=[],reads=[]
  let now=when
  const add=(id,content=text,time=when,workspaceKey='main')=>{
    const item={kind:'DSH',id,workspaceKey,read(period){
      reads.push(id)
      return statements('DSH',[message(content,time)],period)
    }}
    data.push(item)
    return item
  }
  const scan=async()=>({list:data})
  const open=()=>studio(null,{folder,clock:()=>now,scan})
  const app=open()
  const call=(method,p={})=>app.call(method,{account:'alice',...p})
  const start=async()=>{
    const {key}=await call('start')
    await call('list',{key,kind:'DSH'})
    return key
  }
  return {call,start,add,open,reads,tick:n=>{now=n}}
}

test('weekly reads message time in all five formats, not the last edit time',()=>{
  const period=periodFor(when,false)
  assert.equal(period.start,monday)
  const last=periodFor(when,true)
  assert.equal(last.end,monday)
  const iso=new Date(monday).toISOString()
  assert.deepEqual(statements('DSH',[message(text,monday),message(text,monday-1),message(text,when+1),message(text)],period),[text])
  assert.equal(period.undated,1)
  assert.deepEqual(statements('Codex',[{type:'event_msg',timestamp:iso,payload:{type:'user_message',message:text}}],period),[text])
  for(const kind of ['Claude Code','OMP','OpenClaw']){
    const row={type:kind==='Claude Code'?'user':'message',timestamp:iso,message:{role:'user',content:text}}
    assert.deepEqual(statements(kind,[row,{...row,timestamp:new Date(monday-1).toISOString()}],period),[text])
  }
  assert.deepEqual(suggestions(['今天跑一下检查','这次用英文','我习惯用表格','以后默认发送到 abc@example.org']),['我习惯用表格'])
})

test('Markdown is plain text, validated and isolated from other accounts',async t=>{
  const {call,open}=await fixture(t)
  const input=new File(['# 我的档案\n我负责测试'],'chief.MD')
  const md=await markdownDraft(input)
  await assert.rejects(markdownDraft(new File(['hello'],'test.txt')))
  await assert.rejects(markdownDraft(new File([new Uint8Array([0xff])],'test.md')))
  await assert.rejects(markdownDraft(new File(['a'.repeat(131073)],'test.markdown')))
  await assert.rejects(call('importMarkdown',{text:'x'.repeat(4001)}))
  await call('importMarkdown',{text:md})
  assert.equal(open().profile({account:'alice'}),md)
  assert.equal(open().profile({account:'bob'}),'')
  await assert.rejects(call('importMarkdown',{text:'stale'}))
  await call('importMarkdown',{text:'新档案',updated:when})
  assert.equal((await call('profile')).imported,true)
})

test('only selected sources produce candidates and only approved edits reach the draft',async t=>{
  const {call,add,start,open,reads}=await fixture(t)
  add('a');add('b');add('private');add('other',text,when,'other')
  const key=await start()
  await call('privacy',{key,id:'private',locked:true})
  await assert.rejects(call('weeklyScope',{key,ids:['private']}))
  await call('weeklyScope',{key,ids:['a','b'],future:true})
  add('new','每周整理工作计划')
  const week=await call('weeklyRun')
  assert.deepEqual(reads,['a','b','new'])
  assert.equal(week.pending.length,2)
  assert.equal(week.pending[0].count,2)
  assert.equal(open().profile({account:'alice'}),'')
  const id=week.pending[0].id
  await assert.rejects(call('weeklyDecide',{id,action:'keep',account:'bob',text}))
  await call('weeklyDecide',{id,action:'keep',text:'先给结论'})
  await call('weeklyDecide',{id:week.pending[1].id,action:'discard'})
  assert.equal((await call('weeklyRun')).pending.length,0)
  assert.match(open().profile({account:'alice'}),/先给结论$/)
  assert.equal((await call('weekly',{account:'bob'})).rules.length,0)
  await call('privacy',{key,id:'a',locked:true})
  assert.equal(open().profile({account:'alice'}),'')
  await call('forget')
  assert.equal((await call('weekly')).count,0)
})

test('auto review is opt-in, handles the previous week once, and survives restart',async t=>{
  const {call,add,start,open,reads,tick}=await fixture(t)
  add('old',text,monday-1);add('today')
  const key=await start()
  await call('weeklyScope',{key,ids:['old','today']})
  assert.equal(await call('weeklyDue'),null)
  assert.equal(reads.length,0)
  await call('weeklyAuto',{enabled:true})
  const first=await call('weeklyDue')
  assert.equal(first.pending[0].count,1)
  assert.equal(await open().call('weeklyDue',{account:'alice'}),null)
  tick(+new Date(2026,11,21))
  assert.ok(await call('weeklyDue'))
  await call('weeklyDecide',{id:first.pending[0].id,action:'keep',text})
  assert.equal((await call('weeklyDecide',{id:first.pending[0].id,action:'remove'})).rules.length,0)
})

test('changing privacy in a different window cancels a review before it saves',async t=>{
  const {call,add,start,open}=await fixture(t)
  const row=add('a')
  const key=await start()
  await call('weeklyScope',{key,ids:['a']})
  const other=open()
  const p={account:'alice',...await other.call('start',{account:'alice'})}
  await other.call('list',{...p,kind:'DSH'})
  row.read=async()=>{await other.call('privacy',{...p,id:'a',locked:true});return [text]}
  await assert.rejects(call('weeklyRun'),/已变更/)
  assert.equal((await call('weekly')).pending.length,0)
})
