import {homedir} from 'node:os'
import {basename,join,resolve,relative,sep} from 'node:path'
import {lstat,readdir,realpath,open} from 'node:fs/promises'
import {constants} from 'node:fs'
import {createHash} from 'node:crypto'

export const digest=s=>createHash('sha256').update(s).digest('hex')
export const kinds=['DSH','Codex','Claude Code','OpenClaw','OMP']
const clean=v=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,150):''
const rows=buf=>buf.toString('utf8').split('\n').flatMap(line=>{
  if(!line.startsWith('{'))return []
  try{return [JSON.parse(line)]}catch{return []}
})
const body=v=>typeof v==='string'?v:Array.isArray(v)?v.filter(p=>['input_text','text'].includes(p?.type)&&!p.synthetic)
  .map(p=>p.text??p.data?.text).filter(s=>typeof s==='string').join('\n'):''
const valid=s=>s && !/^(?:<environment_context>|<permissions instructions>|<turn_aborted>|<system-reminder>|# AGENTS\.md instructions|<local-command-|<command-name>|<task-notification>)/i.test(s)
function eventTime(value){
  if(typeof value==='number')return value<1e11?value*1000:value
  return typeof value==='string'?Date.parse(value):NaN
}
export function statements(kind,events,period) {
  const out=[]
  const codex=kind==='Codex'&&events.some(e=>e.type==='event_msg'&&e.payload?.type==='user_message')
  for(const e of events){
    let text
    if(kind==='DSH'){
      if(e.type==='user/message' && e.data?.source?.kind==='user')text=body(e.data.content)
    }else if(kind==='Codex'){
      const p=e.payload
      if(codex && e.type==='event_msg' && p?.type==='user_message')text=p.message
      if(!codex && e.type==='response_item'&&p?.type==='message'&&p.role==='user')text=body(p.content)
    }else if(e.message?.role==='user'&&!e.isMeta&&!e.isSidechain &&
        (kind==='Claude Code'?e.type==='user':e.type==='message')){
      text=body(e.message.content)
    }
    if(typeof text!=='string')continue
    if(period){
      const time=eventTime(e.time??e.timestamp??e.message?.timestamp??e.payload?.timestamp)
      if(!Number.isFinite(time)){period.undated++;continue}
      if(time<period.start||time>=period.end)continue
    }
    text=text.trim()
    if(!valid(text)||/-----BEGIN [\w ]*PRIVATE KEY-----|(?:api[_ -]?key|password|secret|token|密码|令牌)\s*[:=]|Bearer\s+\S+|sk-[a-z0-9_-]{16,}/i.test(text))continue
    out.push(text.slice(0,1800))
  }
  return out
}

function roots(home,env){
  return {
    'Codex':join(env.CODEX_HOME||join(home,'.codex'),'sessions'),
    'Claude Code':join(env.CLAUDE_CONFIG_DIR||join(home,'.claude'),'projects'),
    OpenClaw:join(env.OPENCLAW_STATE_DIR||join(home,'.openclaw'),'agents'),
    OMP:join(env.PI_CODING_AGENT_DIR||join(home,'.omp','agent'),'sessions')
  }
}
async function safeOpen(root,path){
  const target=await realpath(path)
  const part=relative(root,target)
  if(target!==path||part==='..'||part.startsWith('..'+sep))throw Error()
  const f=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0))
  const stat=await f.stat()
  if(!stat.isFile()||stat.nlink!==1){await f.close();throw Error()}
  return {f,stat}
}
async function prefix(f,n){
  const b=Buffer.alloc(n)
  const {bytesRead}=await f.read(b,0,n,0)
  return b.subarray(0,bytesRead)
}
// Codex can embed a large tool schema in the first line. Read only the
// leading metadata in that case, keeping the scan bounded to the same 64 KiB.
function codexHeader(chunk){
  const line=chunk.toString('utf8').split('\n',1)[0]
  if(!/^\{[^{}]*"type"\s*:\s*"session_meta"\s*,\s*"payload"\s*:\s*\{/.test(line))return
  const prefix=line.split(/"(?:base_instructions|dynamic_tools|developer_instructions)"\s*:/,1)[0]
  if(/"subagent"\s*:/.test(prefix))return
  const field=name=>{
    const token=prefix.match(new RegExp('"'+name+'"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")'))?.[1]
    return token&&JSON.parse(token)
  }
  const id=field('id'),cwd=field('cwd')
  if(id&&cwd)return {id,cwd}
}
async function external(kind,path,signal){
  const list=[]
  let skipped=0
  const root=resolve(path)
  const codexNames=new Map()
  if(kind==='Codex'){
    try{
      const parent=resolve(root,'..')
      const {f}=await safeOpen(parent,join(parent,'session_index.jsonl'))
      try { for(const row of rows(await prefix(f,4*1024*1024))) if(row.id&&row.thread_name)codexNames.set(row.id,row.thread_name) }
      finally{await f.close()}
    }catch{}
  }
  if(!(await lstat(root)).isDirectory()||await realpath(root)!==root)throw Error()
  async function walk(dir,depth){
    for(const ent of await readdir(dir,{withFileTypes:true})){
      if(signal?.aborted)throw Error()
      const file=join(dir,ent.name)
      if(ent.isDirectory()&&depth>0&&ent.name!=='subagents'){
        try{await walk(file,depth-1)}catch{skipped++}
        continue
      }
      if(!ent.isFile()||!ent.name.endsWith('.jsonl')||ent.name.startsWith('agent-'))continue
      if(kind==='OpenClaw'&&basename(dir)!=='sessions')continue
      if(kind==='Codex'&&!ent.name.startsWith('rollout-'))continue
      if(list.length>=2000){skipped++;continue}
      try{
        const {f,stat}=await safeOpen(root,file)
        let chunk
        try{chunk=await prefix(f,Math.min(stat.size,65536))}finally{await f.close()}
        const head=rows(chunk)
        const first=kind==='Codex'?head.find(r=>r.type==='session_meta')?.payload??codexHeader(chunk):
          kind==='Claude Code'?head.find(r=>r.sessionId||r.cwd):head.find(r=>r.type==='session')
        if(!first||first.isSidechain||first.source?.subagent){skipped++;continue}
        const base=basename(file,'.jsonl')
        const source=clean(first.sessionId||first.id)||base
        const cwd=first.cwd||head.find(x=>x.cwd)?.cwd
        const workspace=clean(cwd) || (kind==='OpenClaw'?basename(resolve(dir,'..')):basename(dir))
        const title=clean(codexNames.get(source)||first.title||head.find(x=>x.customTitle)?.customTitle||head.find(x=>x.type==='session_info')?.name)
        const mark=[stat.dev,stat.ino,stat.mtimeMs,stat.size].join('/')
        list.push({source,workspace,title:title||'会话 · '+source.slice(-10),time:Math.round(stat.mtimeMs),
          scopePath:typeof cwd==='string'?cwd:null,
          async read(period){
            const {f,stat:s}=await safeOpen(root,file)
            try {
              if(mark!==[s.dev,s.ino,s.mtimeMs,s.size].join('/'))throw Error('会话已更新，请刷新后重新选择')
              if(s.size>32*1024*1024)throw Error('会话超过 32 MiB，已跳过')
              const data=await f.readFile()
              const after=await f.stat()
              if(after.mtimeMs!==s.mtimeMs||after.size!==s.size)throw Error('读取期间会话已更新')
              return statements(kind,rows(data),period)
            } finally {await f.close()}
          }
        })
      }catch{skipped++}
    }
  }
  await walk(root,kind==='Codex'?3:kind==='OpenClaw'?2:1)
  return {list,skipped}
}
async function dsh(ctx,owned){
  const db=ctx.get('sessionPersistence')
  const live=ctx.get('sessions')
  const workspaces=await ctx.get('workspaceRegistry')?.list?.()||[]
  const parents=new Map((workspaces.items??workspaces).flatMap(w=>(w.sessionIds??[]).map(id=>[id,w.path])))
  const entries=await db.list()
  return {skipped:0,list:entries.filter(e=>owned?owned(e.header.id):!e.header.parentSession&&e.header.origin!=='subagent').map(({header:h,revision})=>({
    source:h.id,workspace:parents.get(h.id)||h.cwd||'未分配工作区',title:clean(h.title)||'会话 · '+h.id.slice(-10),
    time:Number(h.updatedAt||h.createdAt)||0,
    scopePath:parents.get(h.id)||h.cwd,
    async read(period){
      const info=await db.stat(h.id)
      if(!info || JSON.stringify(revision)!==JSON.stringify(info.revision))throw Error('会话已更新，请刷新后重新选择')
      const current=live?.get(h.id)
      if(current)return statements('DSH',current.snapshotEvents(),period)
      const handle=await db.open(h.id,'read')
      try{return statements('DSH',(await handle.read()).events,period)}
      finally{await handle.close()}
    }
  }))}
}
export async function catalog(ctx,kind,signal,env=process.env,home=homedir(),owned){
  if(!kinds.includes(kind))throw Error('未知来源')
  const result=kind==='DSH'?await dsh(ctx,owned):await external(kind,roots(home,env)[kind],signal)
  return {...result,list:result.list.sort((a,b)=>b.time-a.time).map(item=>({
    ...item,kind,id:digest(JSON.stringify([kind,item.source])),
    workspaceKey:item.scopePath?digest(JSON.stringify([kind,item.scopePath])):null
  }))}
}
