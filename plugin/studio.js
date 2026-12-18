import {randomUUID} from 'node:crypto'
import {mkdirSync,writeFileSync,readFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {catalog,kinds,digest} from './sources.js'

const directory=()=>join(process.env.DSH_HOME||join(homedir(),'.dsh'),'chiefchat')
function localNotes(input){
  const lines=input.split(/[\n。！？]/).map(x=>x.trim()).filter(x=>x.length>=4&&x.length<240)
  const useful=lines.filter(x=>/我(们)?(的|是|负责|希望|想要|习惯|倾向|经常|目前|主要)|请用|偏好|I (am|prefer|work|manage|lead)/i.test(x))
  return [...new Set(useful)].slice(-4).map(s=>'• '+s).join('\n')
}
function fail(message){throw Object.assign(Error(message),{safe:true})}

export function studio(ctx,{folder=directory(),scan=catalog,model}={}){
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
  function profile(p){
    return read().profiles[scope(p)]?.text||''
  }
  async function call(method,p,signal){
    const account=scope(p)
    const state=read()
    const current=state.profiles[account]
    if(method==='profile')return {text:current?.text||'',count:current?.sources.length||0,updated:current?.updated,model:!!model}
    if(method==='forget'){
      delete state.profiles[account];save(state)
      return {}
    }
    const now=Date.now()
    for(const [key,value] of scans)if(value.until<now)scans.delete(key)
    if(method==='start'){
      if(scans.size>=12)scans.delete(scans.keys().next().value)
      const key=randomUUID()
      scans.set(key,{account,until:now+1800000,items:new Map(),used:new Set(),revision:0})
      return {key,model:!!model,kinds}
    }
    const scanState=scans.get(p.key)
    if(!scanState||scanState.account!==account)fail('选择已过期，请重新扫描')
    const {items,used}=scanState
    scanState.until=now+1800000
    if(method==='close'){scans.delete(p.key);return {}}
    if(method==='list'){
      if(!kinds.includes(p.kind))fail('来源无效')
      let result
      try{result=await scan(ctx,p.kind,signal)}catch(e){
        return {rows:[],status:e.code==='ENOENT'?'未找到记录目录':'暂不可读取'}
      }
      const rows=[]
      for(const item of result.list){
        if(items.has(item.id))continue
        items.set(item.id,item)
        const {id,kind,workspace,title,time,source}=item
        rows.push({id,kind,workspace,title,time,private:state.private.includes(id),
          included:Object.values(state.profiles).some(record=>record.sources.includes(id)),session:kind==='DSH'?source:undefined})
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
  return {call,profile}
}
