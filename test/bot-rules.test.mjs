import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {installPreferences} from '../plugin/bot-rules.js'
import {studio} from '../plugin/studio.js'

test('owner-confirmed rules reach only the intended Bot, including subsequent scheduled tasks',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'chief-scopes-'))
  t.after(()=>rm(folder,{recursive:true,force:true}))
  let rpc,section
  const ctx={
    effect:f=>f(),connection:{rpc:{handle:(path,handler)=>{assert.equal(path,'/chiefchat-bot');rpc=handler}}},
    systemPrompt:{section:s=>{section=s}}
  }
  const bots={
    secretary:{id:'secretary',name:'秘书',sessionId:'chat',tasks:[{sessionId:'task',segments:[{sessionId:'past'}]},{sessionId:'group-task',roomId:'group'}]},
    coder:{id:'coder',name:'编程',sessionId:'dev'}
  }
  const rt={ctx,state:{bots},chatOf:id=>bots[id].sessionId,botOf:id=>bots[id],
    selfOf:sid=>sid==='dev'?'coder':['chat','task','past','group-task','group','next'].includes(sid)?'secretary':undefined,
    isTeamSession:sid=>!!rt.selfOf(sid)}
  const calls=[],data=[]
  function add(id,text){
    data.push({id,source:id,kind:'DSH',workspaceKey:'shared',read:()=>{calls.push(id);return [text]}})
  }
  add('chat','你好')
  add('task','周报里请先列风险')
  add('past','以前的内容')
  add('dev','以后提交代码要附测试')
  add('group-task','每周给大家发报告')
  add('group','默认使用群资料')
  add('ordinary','默认使用中文')
  let now=+new Date(2026,11,20,13)
  installPreferences(rt,{folder,clock:()=>now,scan:async()=>({list:data})})
  assert.equal(section.interpolate,false)
  const prompt=id=>section.text({agent:{id}})
  const owner={principal:{kind:'owner'}}
  assert.equal((await rpc('weeklyTargets',{},null,{})).ok,false)
  async function run(target,method,p={}){
    const response=await rpc(method,{...p,target},null,owner)
    if(!response.ok)throw Error(response.error.message)
    return response.value
  }
  const sec='bot:secretary'
  assert.equal((await run('all','weeklyTargets')).length,3)
  await assert.rejects(run('bot:unknown','weekly'))
  await assert.rejects(run(sec,'importMarkdown',{text:'unsafe'}))
  const privateStudio=studio(ctx,{folder})
  await privateStudio.call('importMarkdown',{account:'alice',text:'秘密草稿'})
  for(const [target,ids] of [[sec,['chat','task','past']],['bot:coder',['dev']],['all',['ordinary']]]){
    const {key,kinds}=await run(target,'start')
    if(target!=='all'){
      assert.deepEqual(kinds,['DSH'])
      await assert.rejects(run(target,'list',{key,kind:'Codex'}))
    }
    const {rows}=await run(target,'list',{key,kind:'DSH'})
    assert.deepEqual(rows.map(r=>r.id),ids)
    await assert.rejects(run(target,'weeklyScope',{key,ids:['group-task']}))
    await run(target,'weeklyScope',{key,ids,future:true,auto:target===sec})
    const {pending}=await run(target,'weeklyRun')
    assert.equal(pending.length,1)
    const {id,text}=pending[0]
    assert.ok(!prompt(ids[0]).includes(text))
    await run(target,'weeklyDecide',{id,text,action:'keep'})
  }
  assert.deepEqual(calls,['chat','task','past','dev','ordinary'])
  bots.secretary.tasks.push({sessionId:'next'})
  add('next','写周报时记得附上进度表')
  for(const sid of ['next','chat','task']){
    assert.match(prompt(sid),/周报里请先列风险/)
    assert.match(prompt(sid),/默认使用中文/)
    assert.doesNotMatch(prompt(sid),/提交代码|秘密草稿/)
  }
  assert.match(prompt('dev'),/提交代码/)
  assert.match(prompt('dev'),/使用中文/)
  assert.doesNotMatch(prompt('dev'),/周报/)
  assert.equal(prompt('ordinary'),'')
  assert.equal(privateStudio.profile({account:'alice'}),'秘密草稿')
  now+=86400000
  assert.equal(await run('all','weeklyDueLocal'),true)
  assert.equal(await run('all','weeklyDueLocal'),false)
  const [candidate]=(await run(sec,'weekly')).pending
  assert.match(candidate.text,/附上进度表/)
  await run(sec,'weeklyDecide',{action:'discard',id:candidate.id})
  assert.doesNotMatch(prompt('next'),/进度表/)
  const {key}=await run(sec,'start')
  await run(sec,'list',{key,kind:'DSH'})
  await run(sec,'privacy',{key,id:'task',locked:true})
  assert.doesNotMatch(prompt('next'),/周报/)
  assert.match(prompt('next'),/默认使用中文/)
})
