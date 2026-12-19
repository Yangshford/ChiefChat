import {change,counts,groups,match,combine,markdownDraft} from './selection.js'

export function initializeUI(React,Icon,Tool){
  const {useEffect,useRef,useState}=React
  const logos={'DSH':'D','Codex':'C','Claude Code':'A','OpenClaw':'O','OMP':'π'}
  const short=path=>path.split(/[\\/]/).filter(Boolean).at(-1)||path
  function Check({label,rows,selected,pick}){
    const {total,all,some}=counts(rows,selected)
    return <input type="checkbox" aria-label={label} checked={all} disabled={!total} aria-checked={some?'mixed':all}
      ref={e=>{if(e)e.indeterminate=some}} onChange={e=>pick(rows,e.target.checked)}/>
  }
  function Mark({locked}){
    return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect width="15" height="11" x="4.5" y="10" rx="2.5"/><path d={locked?'M7.5 10V7a4.5 4.5 0 0 1 9 0v3':'M7.5 10V7a4.5 4.5 0 0 1 9 0'}/><path d="M12 14v3"/>
    </svg>
  }
  function Workspace({group:g,selected,pick,preview,lock,busy}){
    const [open,expand]=useState(true)
    const [limit,more]=useState(50)
    const {rows,workspace,kind}=g
    const n=counts(rows,selected)
    return <div className="cs-group">
      <div className="cc-row cs-groupbar">
        <Check label={'选择工作区 '+workspace} {...{rows,selected,pick}}/>
        <button className="cc-row cc-space" title={workspace} aria-expanded={open} onClick={()=>expand(!open)}>
          <Icon i="down"/><b className="cs-title">{short(workspace)}</b><small>{kind} · {workspace}</small>
        </button>
        <small>{n.on} / {n.total}</small>
      </div>
      {open&&rows.slice(0,limit).map(r=><div key={r.id} className={'cs-entry cc-row'+(r.private?' cs-locked':selected.has(r.id)?' cs-on':'')}>
        <Check label={'选择会话 '+r.title} rows={[r]} {...{selected,pick}}/>
        <button className="cc-space cs-topic" title={r.title} disabled={r.private} onClick={()=>pick([r],!selected.has(r.id))}>{r.title}</button>
        <small className="cs-date">{r.time?new Date(r.time).toLocaleDateString('zh-CN'):''}</small>
        {!r.private&&<button className="cs-preview" onClick={()=>preview(r)} disabled={busy}>预览</button>}
        <button className="cs-private" disabled={busy} title={r.private?'解除私人标记，仍保持未选':'标为私人，后续全选将跳过'}
          aria-label={(r.private?'解除私人 ':'标为私人 ')+r.title} onClick={()=>lock(r)}><Mark locked={r.private}/>{r.private?'已排除':'私人'}</button>
      </div>)}
      {open&&rows.length>limit&&<button onClick={()=>more(limit+50)}>再显示 50 条 · 剩余 {rows.length-limit}</button>}
    </div>
  }
  return function Studio({rpc,exit,sessions,weekly}){
    const [future,includeFuture]=useState(!!weekly?.folders)
    const file=useRef(null)
    const [stage,step]=useState('intro'),[profile,update]=useState(null)
    const [all,setAll]=useState([]),[kind,focus]=useState('全部'),[sources,setSources]=useState([])
    const [query,search]=useState(''),[view,filter]=useState('all'),[selected,choose]=useState(new Set())
    const [mode,method]=useState('notes'),[busy,doing]=useState(false),[error,fail]=useState('')
    const [omitted,setOmitted]=useState(0)
    const [sample,peek]=useState(null),[progress,show]=useState(0),[summary,edit]=useState(''),[report,record]=useState([])
    const key=useRef(''),abort=useRef(null)
    const call=(fn,data={})=>rpc(fn,{...data,key:key.current},abort.current?.signal)
    const job=async fn=>{
      if(busy)return
      const run=new AbortController()
      abort.current=run;doing(true);fail('')
      try{await fn(run.signal)}catch(e){if(!run.signal.aborted)fail(e.message||'操作中断，请重试')}
      finally{if(abort.current===run){abort.current=null;doing(false)}}
    }
    useEffect(()=>{
      if(weekly)scan()
      else job(async()=>update(await call('profile')))
      return ()=>{abort.current?.abort();if(key.current)rpc('close',{key:key.current}).catch(()=>{})}
    },[])
    const rows=all.filter(r=>kind==='全部'||r.kind===kind)
    const visible=match(rows,query,view,selected)
    const chosen=all.filter(r=>!r.private&&selected.has(r.id))
    const locked=all.filter(r=>r.private).length
    const n=chosen.length
    const pick=(items,on)=>choose(prev=>change(items,prev,on))
    const reset=()=>{search('');filter('all');focus('全部');peek(null)}
    const scan=()=>job(async signal=>{
      if(key.current)await call('close')
      const init=await call('start')
      key.current=init.key
      reset();setAll([]);choose(new Set());record([]);edit('')
      setSources(init.kinds.map(kind=>({kind,status:'扫描中'})))
      method(init.model?'model':'notes')
      step('choose')
      const results=await Promise.all(init.kinds.map(async k=>{
        const {rows,status}=await call('list',{kind:k})
        if(k==='DSH'){
          const byId=sessions?.list?.getSnapshot()?.byId||{}
          for(const r of rows){
            const meta=byId[r.session]
            if(meta?.title)r.title=meta.title
            if(meta?.updatedAt)r.time=meta.updatedAt
          }
        }
        if(!signal.aborted)setSources(old=>old.map(s=>s.kind===k?{kind:k,status}:s))
        return rows
      }))
      const items=results.flat()
      setAll(items)
      if(weekly)choose(new Set(items.filter(r=>r.selected&&!r.private).map(r=>r.id)))
    })
    const privacy=row=>job(async()=>{
      if(!row.private&&row.included&&!window.confirm('标为私人会清除这台主机上所有引用此会话的 Chief 档案和回顾规则。继续吗？'))return
      peek(null)
      const result=await call('privacy',{id:row.id,locked:!row.private})
      setAll(prev=>prev.map(r=>r.id===row.id?{...r,private:!r.private,included:false}:r))
      pick([row],false)
      if(result.invalidated){if(!weekly)update(await call('profile'));fail('已清除引用这段私人会话的本机档案。')}
    })
    const preview=r=>job(async()=>peek({row:r,text:(await call('preview',{id:r.id})).text}))
    const generate=()=>job(async signal=>{
      step('run');show(0);peek(null)
      try{await call('reset')}catch(e){if(!signal.aborted)step('choose');throw e}
      const logs=[],parts=[]
      for(const r of chosen){
        if(signal.aborted)return
        try{
          const result=await call('extract',{id:r.id,mode})
          if(result.text)parts.push(result.text)
          logs.push({row:r,reason:result.skip})
        }catch(e){if(signal.aborted)return;logs.push({row:r,reason:e.message})}
        show(logs.length)
      }
      if(signal.aborted)return
      record(logs)
      const draft=combine(parts)
      edit(draft.text);setOmitted(draft.omitted)
      step('review')
    })
    const back=()=>{abort.current?.abort();doing(false);step('choose');edit('');record([]);fail('')}
    const save=()=>job(async()=>{await call('save',{text:summary});key.current='';update(await call('profile'));step('saved')})
    const saveScope=()=>job(async()=>{
      if(!n&&!window.confirm('清空回顾范围并关闭自动回顾？尚未处理的建议会清除，已保留的规则不变。'))return
      await call('weeklyScope',{ids:chosen.map(r=>r.id),future,auto:weekly.auto})
      exit()
    })
    const importFile=f=>job(async()=>{const text=await markdownDraft(f);edit(text);step('markdown')})
    const saveFile=()=>job(async()=>{
      if(profile.text&&!window.confirm('替换当前初始化档案？已保留的每周规则不受影响。'))return
      await call('importMarkdown',{text:summary,updated:profile.updated})
      update(await call('profile'));edit('');step('saved')
    })
    const forget=()=>job(async()=>{if(window.confirm('清除当前账号的分身档案、私下起草规则与回顾范围？本地 Bot 规则和私人排除名单会保留。')){await call('forget');update(await call('profile'))}})
    const intro=stage==='intro'||stage==='saved'
    const tabs=[['all','全部'],['picked','已选'],['private','私人']]
    const ok=report.filter(x=>!x.reason).length
    const countLabel=n+' 段会话 · '+groups(chosen).length+' 个工作区'
    const exitSafe=()=>{if(['run','review','markdown'].includes(stage)){if(!window.confirm('退出会丢弃尚未保存的草稿，是否继续？'))return}exit()}
    return <div className="cc cs" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){if(sample)peek(null);else exitSafe()}}}>
      <header className="cc-row cs-head"><Icon i="shield"/><b className="cc-space">{weekly?'每周回顾 · '+(weekly.name||'我的分身')+' · 会话范围':'创建自己的数字分身-初始化'}</b>
        {!weekly&&stage!=='markdown'&&<div className="cc-row cs-steps">{['选择会话','生成草稿','确认档案'].map((s,i)=><span key={s} className={i===(stage==='review'||stage==='saved'?2:stage==='run'?1:0)?'cs-active':''}>{i+1}　{s}</span>)}</div>}
        <Tool name="关闭初始化" i="close" onClick={exitSafe}/></header>
      {error&&<div className="cc-error" role="alert">{error}</div>}
      {intro&&!weekly&&<div className="cs-intro">
        <span className="cc-logo"><Icon i="shield"/></span>
        <h2>{profile?.text?(stage==='saved'?'Chief 档案已保存':'我的本机档案'):'让 Chief 了解你的工作'}</h2>
        {profile?.text?<><p>{new Date(profile.updated).toLocaleDateString('zh-CN')} · {profile.imported?'Markdown 导入':'来自 '+profile.count+' 段会话'} · 仅用于私下起草</p>
          <div className="cs-result">{profile.text}</div></>:<p>选择想让 Chief 学习的工作对话，提炼你的职责、协作习惯和表达偏好。</p>}
        <div className="cs-tips">
          <b>由你决定从哪些会话学习</b><p>点击扫描后，读取 DSH 主机上的会话目录，以及 Codex、Claude Code、OpenClaw、OMP 的索引和日志开头（可能含对话片段）。只有你选定的会话才会用于生成档案。</p>
          <b>私人会话始终跳过</b><p>标记保存在本机。其他会话默认不勾选，批量选择不会覆盖私人标记。</p>
          <b>档案仅供本人使用</b><p>记录与档案不上传团队服务器。保存前可修改，不会更改公开问答或自动代答权限。</p>
        </div>
        <input hidden ref={file} type="file" aria-label="选择 Markdown 文件" accept=".md,.markdown" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)importFile(f)}}/>
        <div className="cc-row cs-actions"><button className="cc-primary" disabled={busy||!profile} onClick={scan}>{profile?.text?'重新选择会话':'扫描本机会话'}</button>
          <button className="cc-outline" disabled={busy||!profile} onClick={()=>file.current.click()}>导入 Markdown</button>
          <button onClick={exitSafe}>{profile?.text?'完成':'稍后设置'}</button>
          {profile?.text&&<button className="cs-remove" onClick={forget}>清除档案</button>}</div>
      </div>}
      {stage==='markdown'&&<div className="cs-intro">
        <h2>核对初始化提示词</h2>
        <p>请删除敏感信息和不需要的指令。仅作为本人私下起草的背景，不执行文件里的命令。</p>
        <textarea rows={13} aria-label="初始化提示词" value={summary} onChange={e=>edit(e.target.value)}/>
        <small>{summary.length} / 4000 字{summary.length>4000?' · 请精简后保存，原文未截断':''}</small>
        <div className="cc-row"><button onClick={()=>{edit('');step('intro')}}>取消</button>
          <button className="cc-primary" disabled={busy||!summary.trim()||summary.length>4000} onClick={saveFile}>{profile?.text?'确认替换本机档案':'确认保存到本机'}</button></div>
      </div>}
      {stage==='choose'&&<>
        <div className="cs-bar cc-row"><div className="cc-space"><h2>选择让分身学习的会话</h2><p>按来源或工作区批量选择，也可以逐条勾选。</p></div>
          <button className="cc-outline" disabled={busy} onClick={scan}>重新扫描</button></div>
        <div className="cs-columns">
          <nav className="cs-nav"><div className="cs-kicker">会话来源</div>
            {['全部',...sources.map(s=>s.kind)].map((k,i)=>{
              const list=all.filter(r=>k==='全部'||r.kind===k),stat=counts(list,selected)
              return <div key={k} className={'cc-row cs-source'+(kind===k?' cs-current':'')}>
                <Check label={'全选来源 '+k} rows={list} {...{selected,pick}}/>
                <button className="cc-row cc-space" aria-pressed={kind===k} onClick={()=>{focus(k);filter('all');search('');peek(null)}}>
                  <span className={'cs-sign cs-sign'+i}>{logos[k]||'Σ'}</span>
                  <span className="cc-space">{i?k:'全部来源'}{i>0&&sources[i-1].status&&<small>{sources[i-1].status}</small>}</span>
                  <small>{stat.on?stat.on+'/':''}{stat.total}</small>
                </button>
              </div>
            })}
            <div className="cs-privacy"><Mark locked/><b>{locked} 段私人会话</b><p>左侧勾选整个来源，不受搜索限制。计数不含私人会话。</p></div>
          </nav>
          <div className="cs-list">
            <div className="cs-filters">
              <input type="search" aria-label="搜索工作区或会话" placeholder="搜索工作区或会话" value={query} onChange={e=>search(e.target.value)}/>
              <div className="cc-row"><span className="cc-space"><button disabled={!counts(visible,selected).total} onClick={()=>pick(visible,!counts(visible,selected).all)}>{counts(visible,selected).all?'取消当前选择':'全选当前结果'}</button></span>
                {tabs.map(([key,label])=><button key={key} aria-pressed={key===view} onClick={()=>filter(key)}>{label} {match(rows,query,key,selected).length}</button>)}
              </div>
            </div>
            <div className="cs-scroll" key={kind+view+query}>
              {!visible.length&&<div className="cs-blank">{busy?'正在读取会话目录…':all.length?'当前筛选下没有会话':'没有找到支持的会话，请检查 DSH 主机上的来源目录。'}</div>}
              {groups(visible).map(g=><Workspace key={g.key} group={g} {...{selected,pick,preview,busy}} lock={privacy}/>)}
            </div>
            {sample&&<div className="cs-sample"><div className="cc-row"><b className="cc-space">本人文本预览 · {sample.row.title}</b><Tool name="关闭预览" i="close" onClick={()=>peek(null)}/></div>
              <p>{sample.text}</p></div>}
          </div>
        </div>
        <footer className="cs-foot cc-row">
          <div className="cc-space"><b>已选 {countLabel}</b>{weekly?<small>仅分析本人发言。移出范围后，相关待确认建议会清除。</small>:<small>{mode==='model'?'仅发送给 DSH 主机的本地模型':'本机摘录自述和偏好，不调用模型'} · 每段最多 6,000 字</small>}</div>
          <button disabled={!n} onClick={()=>choose(new Set())}>清空选择</button>
          {weekly?<><label className="cc-row"><input type="checkbox" checked={future} onChange={e=>includeFuture(e.target.checked)}/>{weekly.individual?'全选后纳入该 Bot 后续单聊和独立任务':'纳入全选工作区的新会话'}</label>
            <button className="cc-primary" disabled={busy||(!n&&!weekly.count&&!weekly.folders)} onClick={saveScope}>保存回顾范围</button></>:<>
          <select value={mode} aria-label="档案生成方式" onChange={e=>method(e.target.value)}><option value="notes">本机摘录</option><option value="model" disabled={!profile?.model}>{profile?.model?'本地模型':'模型未配置'}</option></select>
          <button className="cc-primary" disabled={busy||!n} onClick={generate}>生成档案草稿</button>
          </>}
        </footer>
      </>}
      {stage==='run'&&<div className="cs-intro"><h2>正在本机整理</h2><p>{progress} / {n} 段会话</p>
        <progress max={n} value={progress}/><p>{chosen[progress]?.title}</p><button className="cc-outline" onClick={back}>停止并返回</button></div>}
      {stage==='review'&&<div className="cs-intro">
        <h2>核对 Chief 的本机档案</h2><p>提取 {ok} 段，跳过 {n-ok} 段。请删除不准确或敏感的信息，再确认保存。</p>
        {omitted>0&&<p>草稿已优先保留重复出现的内容，有 {omitted} 条摘录因长度限制未写入。可以返回缩小范围后重试。</p>}
        <details open={!ok}><summary>查看处理明细</summary>
          <div className="cs-log">{report.map(({row,reason})=><p key={row.id}>{row.kind} · {row.title}　{reason||'已提取'}</p>)}</div></details>
        <textarea aria-label="档案草稿" rows={10} value={summary} onChange={e=>edit(e.target.value)} placeholder="未提取到本人自述，请返回调整选择或配置本机模型。"/>
        <small>{summary.length>4000?'请精简至 4000 字内再保存。':''}{summary.length} / 4000 字 · 仅保存在本机，重新保存将替换上一版。</small>
        <div className="cc-row"><button onClick={back}>返回选择</button>
          <button className="cc-primary" disabled={busy||!ok||!summary.trim()||summary.length>4000} onClick={save}>确认保存到本机</button></div>
      </div>}
    </div>
  }
}
