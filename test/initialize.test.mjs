import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,mkdir,writeFile,readFile,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {catalog,statements} from '../plugin/sources.js'
import {studio} from '../plugin/studio.js'
import {change,counts,match,groups,combine} from '../plugin/src/selection.js'

const account='account A'
const members=[{id:1,kind:'DSH',workspace:'a',title:'老项目'},{id:2,kind:'DSH',workspace:'a',title:'私人',private:true},
  {id:3,kind:'DSH',workspace:'b',title:'交接'},{id:4,kind:'OMP',workspace:'a',title:'文档'}]
test('a workspace selection never crosses harness boundaries or unlocks private sessions',()=>{
  const group=groups(members)
  assert.equal(group.length,3)
  const one=change(group[0].rows,new Set(),true)
  assert.deepEqual([...one],[1])
  assert.deepEqual(counts(members,one),{total:3,on:1,all:false,some:true})
  const many=change(members,one,true)
  assert.deepEqual([...many],[1,3,4])
  assert.deepEqual(match(members,'','private',many),[members[1]])
  assert.deepEqual([...change(match(members,'交接','all',many),many,false)],[1,4])
})
async function tmp(t){
  const dir=await mkdtemp(join(tmpdir(),'chief-local-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return dir
}
test('five sources only accept human text, omitting assistant answers, hidden context and tool calls',()=>{
  const text='我负责开发'
  const message={role:'user',content:[{type:'text',text},{type:'tool_result',text:'x'},{type:'text',synthetic:true,text:'internal'}]}
  for(const kind of ['OpenClaw','OMP','Claude Code']){
    const type=kind==='Claude Code'?'user':'message'
    assert.deepEqual(statements(kind,[{type,message},{type,message,isMeta:true},{type,message:{role:'assistant',content:'test'}}]),[text])
  }
  assert.deepEqual(statements('Codex',[
    {type:'response_item',payload:{...message,type:'message'}},
    {type:'event_msg',payload:{type:'user_message',message:text}},
    {type:'event_msg',payload:{type:'user_message',message:'password=hidden'}}]),[text])
  assert.deepEqual(statements('DSH',[{type:'user/message',data:{...message,source:{kind:'user'}}},
    {type:'user/message',data:{...message,source:{kind:'system'}}}]),[text])
})
test('DSH listing reads only metadata, omits child sessions and closes read handles',async()=>{
  let reads=0,closed=false
  const header={id:'abc',cwd:'/projects/p'}
  const db={list:()=>[{header,revision:4},{header:{...header,parentSession:'other'}}],stat:()=>({header,revision:4}),
    open:(id,access)=>{assert.equal(access,'read');reads++;return {read:()=>({events:[{type:'user/message',data:{source:{kind:'user'},content:'我负责开发'}}]}),close:()=>{closed=true}}}}
  const {list}=await catalog({get:k=>k==='sessionPersistence'?db:null},'DSH')
  assert.equal(list.length,1)
  assert.equal(reads,0)
  assert.deepEqual(await list[0].read(),['我负责开发'])
  assert.ok(closed)
})
test('external snapshots skip links, reject changed files, and do not expose full paths as IDs',async t=>{
  const home=await tmp(t)
  const dir=join(home,'.codex','sessions')
  await mkdir(dir,{recursive:true})
  const path=join(dir,'rollout-one.jsonl')
  const row=JSON.stringify({type:'session_meta',payload:{id:'one',cwd:'/work'}})
  await writeFile(path,row)
  await symlink(path,join(dir,'rollout-other.jsonl'))
  const {list}=await catalog(null,'Codex',null,{},home)
  assert.equal(list.length,1)
  assert.match(list[0].id,/^[0-9a-f]{64}$/)
  await writeFile(path,row+'\n{}')
  await assert.rejects(list[0].read())
})
async function fixture(t) {
  const folder=await tmp(t)
  let reads=0
  const scan=async()=>({list:[{id:'s',title:'私密',read(){reads++;return ['我负责数据平台']}}]})
  const open=async(model)=>{
    const s=studio(null,{folder,scan,model})
    const {key}=await s.call('start',{account})
    const call=(method,data)=>s.call(method,{account,key,id:'s',mode:'notes',...data})
    const {rows}=await call('list',{kind:'DSH'})
    return {s,call,rows}
  }
  return {open,folder,reads:()=>reads}
}
test('privacy persists and revokes existing local profiles without restoring a previous selection',async t=>{
  const f=await fixture(t)
  const {s,call}=await f.open()
  await assert.rejects(call('extract',{id:'/tmp/other'}))
  await assert.rejects(call('extract',{account:'different'}))
  assert.equal(f.reads(),0)
  assert.match((await call('extract')).text,/数据平台/)
  await call('save',{text:'档案'})
  assert.equal(s.profile({account}),'档案')
  assert.equal(s.profile({account:'different'}),'')
  const b=await f.open()
  assert.ok((await b.call('privacy',{locked:true})).invalidated)
  assert.equal(s.profile({account}),'')
  const c=await f.open()
  assert.equal(c.rows[0].private,true)
  await assert.rejects(c.call('preview'))
  await assert.rejects(c.call('extract'))
  assert.equal(f.reads(),1)
  assert.doesNotMatch(await readFile(join(f.folder,'identity.json'),'utf8'),/数据平台|私密|档案/)
})
test('a second window excluding a session during model inference blocks the result and save',async t=>{
  const f=await fixture(t)
  const b=await f.open()
  const a=await f.open(async()=>{await b.call('privacy',{locked:true});return '不得保存'})
  await assert.rejects(a.call('extract',{mode:'model'}))
  await assert.rejects(a.call('save',{text:'不得保存'}))
})
test('privacy invalidates pending multi-session drafts, including a later unlock in another window',async t=>{
  const folder=await tmp(t)
  const scan=async()=>({list:['a','b'].map(id=>({id,read:()=>['我负责开发']}))})
  const {call}=studio(null,{folder,scan})
  const start=async()=>{
    const {key}=await call('start',{account})
    await call('list',{key,account,kind:'DSH'})
    return (method,id,data={})=>call(method,{key,account,id,mode:'notes',...data})
  }
  const a=await start(),b=await start()
  await a('extract','a')
  await b('privacy','a',{locked:true})
  await b('privacy','a',{locked:false})
  await assert.rejects(a('extract','b'))
  await assert.rejects(a('save',null,{text:'过期档案'}))
  await a('reset')
  await a('extract','b')
  await a('save',null,{text:'新档案'})
})

test('long tool schemas do not hide Codex workspace metadata',async t=>{
  const dir=await tmp(t)
  const path=join(dir,'.codex','sessions')
  await mkdir(path,{recursive:true})
  const meta={type:'session_meta',payload:{id:'long',cwd:'C:\\我的工作区',dynamic_tools:['x'.repeat(100000)]}}
  await writeFile(join(path,'rollout-long.jsonl'),JSON.stringify(meta))
  const {list}=await catalog(null,'Codex',null,{},dir)
  assert.equal(list[0].workspace,meta.payload.cwd)
})
test('large selections produce a reviewable draft with a disclosed omission count',()=>{
  assert.deepEqual(combine(['我负责开发\n我负责开发','写文档']),{text:'我负责开发\n写文档',omitted:0})
  const draft=combine([...Array.from({length:75},(_,i)=>i+'段'+'x'.repeat(90)),'常用','常用'])
  assert.ok(draft.text.startsWith('常用\n'))
  assert.equal(draft.text.split('\n').length+draft.omitted,76)
  assert.ok(draft.text.length<=4000)
})
