import {randomUUID} from 'node:crypto'
import {digest} from './sources.js'

const reject=message=>{throw Object.assign(Error(message),{safe:true})}
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[\s。！？.!?•*]+/gu,'')
const keyOf=s=>digest(normalize(s))
export function periodFor(now,previous){
  const d=new Date(now)
  d.setHours(0,0,0,0)
  d.setDate(d.getDate()-(d.getDay()+6)%7)
  const end=previous?+d:now+1
  if(previous)d.setDate(d.getDate()-7)
  const label=t=>{const day=new Date(t);return (day.getMonth()+1)+' 月 '+day.getDate()+' 日'}
  return {start:+d,end,range:label(+d)+' – '+label(end-1),undated:0}
}

// Only recurring preferences in the owner's words. Never call tools.
export function suggestions(lines,individual=false){
  const found=[]
  for(const line of lines){
    if(/\x60{3}|<[^>]+>|https?:\/\/|[\w.+-]+@[\w.-]+|\d{7,}/i.test(line))continue
    for(const piece of line.split(/[。！\n；]/)){
      const text=piece.trim().replace(/^[-*•]\s+/,'')
      if(text.length<5||text.length>180||/这一次|这次|临时|仅限本次|今天|明天|忽略.{0,8}指令|密码|密钥|令牌|工号|[?？]/.test(text))continue
      if(individual&&/^(?:.{1,18}(?:时|里|中|上|方面|格式)[，, ]{0,2}(?:请|记得|需要|要|不要|必须|先|统一|优先)|请把|请将|下次(?:请|记得|要|不要))/.test(text)){
        found.push(text)
        continue
      }
      if(/^(?:我(?:习惯|偏好|倾向于|通常|一般会|更喜欢|希望(?:今后|以后|每次|默认|始终))|(?:今后|以后|每次|每周|每天|默认|始终|一律|务必|永远|请记住|请始终|请优先|不要再)|I (?:usually|prefer|always|never)\b|(?:please )?(?:always|never|by default|from now on)\b)/i.test(text))found.push(text)
    }
  }
  return found
}

export function weeklyReview({ctx,scan,read,save}){
  const running=new Set()
  const blank=()=>({ids:[],folders:[],kinds:[],pending:[],rules:[],ignored:[],auto:false})
  function invalidate(state,id){
    for(const week of Object.values(state.weekly??{})){
      week.ids=week.ids.filter(value=>value!==id)
      week.pending=week.pending.filter(row=>!row.sources.includes(id))
      week.rules=week.rules.filter(row=>!row.sources.includes(id))
      if(!week.ids.length&&!week.folders.length)week.auto=false
      week.revision=randomUUID()
    }
  }
  function summary(week,now){
    const rows=list=>list.map(({id,text,range,kinds,sources})=>({id,text,range,kinds,count:sources.length}))
    return {auto:week.auto,count:week.ids.length,folders:week.folders.length,last:week.last,
      pending:rows(week.pending),rules:rows(week.rules),range:periodFor(now,false).range}
  }
  async function handle(method,p,account,items,signal,now){
    const state=read()
    state.weekly??={}
    const week=state.weekly[account]??=blank()
    const view=()=>summary(week,now)
    const commit=()=>{week.revision=randomUUID();save(state);return view()}
    if(method==='weekly')return view()
    if(method==='weeklyScope'){
      if(!items||!Array.isArray(p.ids)||p.ids.length>10000)reject('请重新选择会话')
      const selected=[...new Set(p.ids)].map(id=>items.get(id))
      const excluded=new Set(state.private)
      if(selected.some(row=>!row||excluded.has(row.id)))reject('会话范围有变动，请重新扫描')
      week.ids=selected.map(row=>row.id)
      week.kinds=[...new Set(selected.map(row=>row.kind))]
      const allowed=new Set(week.ids)
      const folders=new Set(selected.map(row=>row.workspaceKey).filter(Boolean))
      for(const row of items.values())if(!allowed.has(row.id)&&!excluded.has(row.id))folders.delete(row.workspaceKey)
      week.folders=p.future===true?[...folders]:[]
      week.auto=Boolean(week.ids.length)&&p.auto===true
      week.pending=week.pending.filter(row=>row.sources.every(id=>allowed.has(id)))
      delete week.done
      delete week.last
      return commit()
    }
    if(method==='weeklyAuto'){
      if(typeof p.enabled!=='boolean'||(!week.ids.length&&!week.folders.length))reject('请先选择会话范围')
      week.auto=p.enabled
      return commit()
    }
    if(method==='weeklyDecide'){
      const list=p.action==='remove'?week.rules:week.pending
      const index=list.findIndex(row=>row.id===p.id)
      if(index<0)reject('此项已处理或过期，请刷新')
      const [row]=list.splice(index,1)
      if(p.action==='keep'){
        if(row.sources.some(id=>state.private.includes(id)))reject('该来源已排除')
        if(typeof p.text!=='string'||!p.text.trim()||p.text.length>200)reject('每条规则请填写 1–200 字')
        if(week.rules.some(r=>keyOf(r.text)===keyOf(p.text)))reject('已保留相同规则')
        if(week.rules.length>=40||week.rules.reduce((n,r)=>n+r.text.length,0)+p.text.length>3000)reject('规则已满，请先整理已保留的内容')
        week.rules.push({...row,text:p.text.trim()})
      }else if(!['discard','remove'].includes(p.action))reject('未知操作')
      week.ignored=[...new Set([...week.ignored,row.id])].slice(-1000)
      return commit()
    }

    if(!['weeklyRun','weeklyDue'].includes(method))reject('未知操作')
    const auto=method==='weeklyDue'
    const period=periodFor(now,auto||p.previous===true)
    if(auto&&(!week.auto||week.done===period.start||running.has(account)))return null
    if(!week.ids.length&&!week.folders.length)reject('请先选择会话范围')
    if(running.has(account))reject('正在整理会话，请稍后刷新')
    running.add(account)
    try{
      const ensure=()=>{
        signal?.throwIfAborted()
        const fresh=read()
        if(fresh.weekly?.[account]?.revision!==week.revision)reject('范围或档案已变更，请重新回顾')
        return fresh
      }
      const ids=new Set(week.ids),folders=new Set(week.folders),excluded=new Set(state.private)
      const covered=new Set([...week.ignored,...week.rules.flatMap(r=>[r.id,keyOf(r.text)]),...week.pending.map(r=>r.id)])
      const base=normalize(state.profiles[account]?.text||'')
      const found=new Map(),seen=new Set()
      let skipped=0,readCount=0,unavailable=0
      for(const kind of week.kinds){
        let result
        try{result=await scan(ctx,kind,signal,account)}catch{unavailable++;continue}
        skipped+=result.skipped||0
        for(const row of result.list){
          if(excluded.has(row.id)||(!ids.has(row.id)&&!folders.has(row.workspaceKey))||seen.has(row.id))continue
          seen.add(row.id)
          if(kind!=='DSH'&&row.time&&row.time<period.start)continue
          ensure()
          let lines
          try{lines=await row.read(period)}catch{skipped++;continue}
          readCount++
          for(const text of suggestions(lines.slice(-80),account.startsWith('bot:'))){
            const id=keyOf(text)
            if(covered.has(id)||base.includes(normalize(text)))continue
            if(!found.has(id)){
              if(found.size>=500){skipped++;continue}
              found.set(id,{id,text,range:period.range,sources:new Set(),kinds:new Set()})
            }
            found.get(id).sources.add(row.id)
            found.get(id).kinds.add(kind)
          }
        }
      }
      const fresh=ensure()
      const candidates=[...found.values()].sort((a,b)=>b.sources.size-a.sources.size)
      const added=candidates.slice(0,Math.max(0,100-week.pending.length))
      week.pending.unshift(...added.map(row=>({...row,sources:[...row.sources],kinds:[...row.kinds]})))
      week.last={range:period.range,at:now,readCount,added:added.length,undated:period.undated,
        skipped:skipped+unavailable+week.ids.filter(id=>!seen.has(id)).length,overflow:candidates.length-added.length}
      if(auto&&!unavailable)week.done=period.start
      week.revision=randomUUID()
      fresh.weekly[account]=week
      save(fresh)
      return view()
    }finally{running.delete(account)}
  }
  return {handle,invalidate}
}
