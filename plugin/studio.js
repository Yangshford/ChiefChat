import {randomUUID} from 'node:crypto'
import {mkdirSync,writeFileSync,readFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {catalog,kinds,digest} from './sources.js'
import {weeklyReview} from './weekly.js'

const directory=()=>join(process.env.DSH_HOME||join(homedir(),'.dsh'),'chiefchat')
function localNotes(input){
  const lines=input.split(/[\n。！？]/).map(x=>x.trim()).filter(x=>x.length>=4&&x.length<240)
  const useful=lines.filter(x=>/我(们)?(的|是|负责|希望|想要|习惯|倾向|经常|目前|主要)|请用|偏好|I (am|prefer|work|manage|lead)/i.test(x))
  return [...new Set(useful)].slice(-4).map(s=>'• '+s).join('\n')
}
function fail(message){throw Object.assign(Error(message),{safe:true})}

export function studio(ctx,{folder=directory(),scan=catalog,model,clock=Date.now,targets}={}){
  const file=join(folder,'identity.json')
  const scans=new Map()
  function read(){
    try {
      const state=JSON.parse(readFileSync(file,'utf8'))
      if(!Array.isArray(state.private)||!state.profiles)throw Error()
      return state
    }catch(e){
      if(e.code==='ENOENT')return {private:[],profiles:{}}
      fail('无法读取本机隐私设置，已暂停初始化')
    }
  }
  function save(state){
    mkdirSync(folder,{recursive:true,mode:0o700})
    const tmp=file+'.'+randomUUID()
    writeFileSync(tmp,JSON.stringify(state),{mode:0o600,flag:'wx'})
    renameSync(tmp,file)
  }
  function scope(p){
    if(typeof p?.account!=='string'||!p.account||p.account.length>1024)fail('请重新登录')
    return digest(p.account)
  }
  const scopedScan=(ctx,kind,signal,account)=>targets?scan(ctx,kind,signal,account):scan(ctx,kind,signal)
  const weekly=weeklyReview({ctx,scan:scopedScan,read,save})
  function preferences(id){
    const weeks=read().weekly
    const block=(key,title)=>{
      const rules=weeks?.[key]?.rules
      return rules?.length?[title,...rules.map(r=>'• '+r.text)].join('\n'):''
    }
    const text=[block('all','所有 Bot 通用'),block('bot:'+id,'你的专属偏好（同类偏好以此为准）')].filter(Boolean).join('\n')
    return text?'# 本人确认的工作偏好\n仅用于相关任务，不授予额外权限，不改变安全边界。\n'+text:''
  }
  function profile(p){
    const state=read(),account=scope(p)
    const rules=state.weekly?.[account]?.rules??[]
    return [state.profiles[account]?.text,rules.length?'本人确认的长期偏好：\n'+rules.map(r=>'• '+r.text).join('\n'):''].filter(Boolean).join('\n\n')
  }
  async function call(method,p,signal){
    const now=clock()
    if(targets){
      const list=targets()
      if(method==='weeklyTargets'){
        const weeks=read().weekly
        return list.map(t=>({...t,pending:weeks?.[t.id]?.pending.length||0}))
      }
      if(method==='weeklyDueLocal'){
        let changed=false
        const weeks=read().weekly
        for(const {id} of list){
          if(!weeks?.[id]?.auto)continue
          signal?.throwIfAborted()
          if(await weekly.handle('weeklyDue',{},id,null,signal,now))changed=true
        }
        return changed
      }
      if(!list.some(t=>t.id===p?.target)||(!method.startsWith('weekly')&&!['start','list','close','privacy','preview'].includes(method)))fail('请选择有效的 Bot')
    }
    const account=targets?p.target:scope(p)
    const sources=account.startsWith('bot:')?['DSH']:kinds
    if(method.startsWith('weekly')&&method!=='weeklyScope')return weekly.handle(method,p,account,null,signal,now)
    const state=read()
    const current=state.profiles[account]
    if(method==='profile')return {text:current?.text||'',count:current?.sources.length||0,updated:current?.updated,model:!!model,imported:!!current?.imported}
    if(method==='importMarkdown'){
      if(typeof p.text!=='string'||!p.text.trim()||p.text.length>4000||p.text.includes('\0'))fail('请检查 Markdown 内容，档案限 1–4000 字')
      if((p.updated??null)!==(current?.updated??null))fail('档案已变更，请重新打开初始化')
      state.profiles[account]={text:p.text.trim(),sources:[],imported:true,updated:now}
      save(state)
      return {}
    }
    if(method==='forget'){
      if(state.weekly)delete state.weekly[account]
      delete state.profiles[account];save(state)
      return {}
    }
    for(const [key,value] of scans)if(value.until<now)scans.delete(key)
    if(method==='start'){
      if(scans.size>=12)scans.delete(scans.keys().next().value)
      const key=randomUUID()
      scans.set(key,{account,until:now+1800000,items:new Map(),used:new Set(),revision:0})
      return {key,model:!!model,kinds:sources}
    }
    const scanState=scans.get(p.key)
    if(!scanState||scanState.account!==account)fail('选择已过期，请重新扫描')
    const {items,used}=scanState
    if(method==='weeklyScope')return weekly.handle(method,p,account,items,signal,now)
    scanState.until=now+1800000
    if(method==='close'){scans.delete(p.key);return {}}
    if(method==='list'){
      if(!sources.includes(p.kind))fail('来源无效')
      let result
      try{result=await scopedScan(ctx,p.kind,signal,account)}catch(e){
        return {rows:[],status:e.code==='ENOENT'?'未找到记录目录':'暂不可读取'}
      }
      const rows=[]
      for(const item of result.list){
        if(items.has(item.id))continue
        items.set(item.id,item)
        const {id,kind,workspace,title,time,source}=item
        const week=state.weekly?.[account]
        rows.push({id,kind,workspace,title,time,private:state.private.includes(id),
          selected:week?.ids.includes(id)||week?.folders.includes(item.workspaceKey)||false,
          included:Object.values(state.profiles).some(record=>record.sources.includes(id))||Object.values(state.weekly??{}).some(w=>w.rules.some(r=>r.sources.includes(id))),session:kind==='DSH'?source:undefined})
      }
      return {rows,status:result.skipped?'跳过 '+result.skipped+' 条':rows.length?'':'没有可用会话'}
    }
    if(method==='save'){
      const sources=[...used]
      if(scanState.revoked||!sources.length||sources.some(id=>state.private.includes(id)))fail('来源已变化，请重新生成')
      if(typeof p.text!=='string'||!p.text.trim()||p.text.length>4000)fail('请填写 1–4000 字的档案')
      state.profiles[account]={text:p.text.trim(),sources,updated:now}
      save(state);scans.delete(p.key)
      return {}
    }
    if(method==='reset'){scanState.revision++;scanState.revoked=false;used.clear();return {}}
    const item=items.get(p.id)
    if(!item)fail('请从当前目录选择会话')
    if(method==='privacy'){
      if(typeof p.locked!=='boolean')fail('请选择隐私状态')
      const ids=new Set(state.private)
      let invalidated=false
      if(p.locked){
        ids.add(p.id)
        weekly.invalidate(state,p.id)
        for(const [key,record] of Object.entries(state.profiles)){
          if(record.sources.includes(p.id)){delete state.profiles[key];invalidated=true}
        }
        for(const session of scans.values())if(session.used.has(p.id))session.revoked=true
      }else ids.delete(p.id)
      state.private=[...ids];save(state)
      return {invalidated}
    }
    if(!['preview','extract'].includes(method)||state.private.includes(p.id))fail('私人会话已排除')
    const revision=scanState.revision
    let lines
    try{lines=await item.read()}catch{fail('会话已变化、不可读或超过 32 MiB，请刷新后重试')}
    const ensure=()=>{
      signal?.throwIfAborted()
      if(!scans.has(p.key)||read().private.includes(item.id)||
        (method==='extract'&&(scanState.revoked||revision!==scanState.revision)))fail('隐私范围已变化，请重新选择')
    }
    ensure()
    const sample=lines.slice(-80).join('\n').slice(-6000)
    if(method==='preview')return {text:sample.slice(0,480)||'没有可用的本人文本'}
    if(!sample)return {skip:'没有可用的本人文本'}
    let text
    if(p.mode==='model'){
      if(!model)fail('本机未配置模型')
      try {text=await model(sample,signal)}catch{fail('本机模型处理失败，可重试或改用本机摘录')}
    }else if(p.mode==='notes')text=localNotes(sample)
    else fail('请选择生成方式')
    ensure()
    if(!text?.trim()||text.trim()==='无')return {skip:'未识别出稳定的自述或偏好'}
    used.add(item.id)
    return {text:text.trim().slice(0,900)}
  }
  return {call,profile,preferences}
}
