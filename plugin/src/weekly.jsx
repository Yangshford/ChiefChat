export function reviewUI(React,Studio){
  const {useState,useEffect,useRef}=React
  function Rule({row,kept,busy,decide}){
    const [editing,edit]=useState(false)
    const [text,write]=useState(row.text)
    return <article className="cw-rule">
      <div className="cw-copy">
        {editing?<textarea autoFocus rows={2} aria-label="编辑规则" maxLength={200} value={text} onChange={e=>write(e.target.value)}/>:<b>{text}</b>}
        <small>{row.kinds.join('、')}　·　{row.count} 段会话　·　{row.range}</small>
      </div>
      <div className="cc-row">
        {kept?<button disabled={busy} onClick={()=>decide(row.id,'remove')}>移除</button>:<>
          <button disabled={busy} onClick={()=>{if(editing)write(row.text);edit(!editing)}}>{editing?'取消编辑':'编辑'}</button>
          <button className="cc-outline" disabled={busy} onClick={()=>decide(row.id,'discard')}>丢弃</button>
          <button className="cc-primary" disabled={busy||!text.trim()} onClick={()=>decide(row.id,'keep',text)}>保留</button>
        </>}
      </div>
    </article>
  }
  return function Weekly({account,localRpc,sessions,revision}){
    const [target,choose]=useState(account?'':'all'),[bots,setBots]=useState([]),[failed,fail]=useState(false)
    const [refresh,reload]=useState(0)
    useEffect(()=>{
      const ctrl=new AbortController()
      localRpc(null,'all')('weeklyTargets',{},ctrl.signal).then(list=>{
        if(!ctrl.signal.aborted){setBots(list);fail(false)}
      }).catch(()=>{if(!ctrl.signal.aborted)fail(true)})
      return ()=>ctrl.abort()
    },[revision,refresh])
    const picker=<label className="cc-row cw-target">规则适用范围
      <select aria-label="规则适用范围" value={target} onChange={e=>choose(e.target.value)}>
        {account&&<option value="">我的分身 · 私下起草</option>}
        {bots.map(t=><option key={t.id} value={t.id}>{t.id==='all'?t.name:t.name+' · 专属'}{t.pending?'　待确认 '+t.pending:''}</option>)}
      </select>
      {failed&&<button onClick={()=>reload(n=>n+1)}>重新加载 Bot</button>}
    </label>
    const waiting=bots.filter(t=>t.pending&&t.id!==target)
    const other=waiting.length>0&&<div className="cc-row cw-other">其他待确认
      {waiting.map(t=><button key={t.id} onClick={()=>choose(t.id)}>{t.name} · {t.pending}</button>)}
    </div>
    return <Review key={target} {...{picker,target,sessions,revision,other}} refreshTargets={()=>reload(n=>n+1)} rpc={localRpc(account,target)} name={bots.find(t=>t.id===target)?.name}/>
  }
  function Review({rpc,sessions,revision,picker,target,name,other,refreshTargets}){
    const individual=target.startsWith('bot:')
    const [week,setWeek]=useState(null),[error,warn]=useState(''),[busy,lock]=useState(false)
    const [scope,select]=useState(false),[kept,tab]=useState(false)
    const active=useRef()
    async function run(method='weekly',params={}){
      if(active.current)return
      const abort=new AbortController()
      active.current=abort
      lock(true);warn('')
      try{
        const value=await rpc(method,params,abort.signal)
        if(!abort.signal.aborted){
          setWeek(value)
          if(target&&method!=='weekly')refreshTargets()
        }
      }catch(e){if(!abort.signal.aborted)warn(e.message)}
      finally{if(active.current===abort){active.current=null;lock(false)}}
    }
    useEffect(()=>{run()},[revision])
    useEffect(()=>()=>{active.current?.abort();active.current=null},[])
    if(scope)return <div className="cw-picker"><Studio weekly={{...week,individual,name}} sessions={sessions} rpc={rpc} exit={()=>{select(false);run()}}/></div>
    const enabled=!!(week?.count||week?.folders)
    const rows=kept?week?.rules:week?.pending
    const last=week?.last
    const decide=(id,action,text)=>run('weeklyDecide',{id,action,text})
    const scan=previous=>{tab(false);run('weeklyRun',{previous})}
    return <section className="bt-board-box cc cw" aria-label="Chief 每周回顾">
      <div className="cw-line">
        <strong>每周回顾</strong>
        {picker}
        <button className="cc-outline" disabled={busy} onClick={()=>{refreshTargets();run()}}>刷新</button>
      </div>
      {other}
      <small>{individual?'只整理「'+(name||'当前 Bot')+'」的单聊和独立任务。保留的规则仅加入该 Bot 的提示词，随请求发给它的模型。':target==='all'?'从选定的普通会话中提取通用偏好。保留的规则会发给所有本地 Bot 使用的模型，请勿包含敏感信息。':'从本机对话中找出长期偏好。只有点「保留」后，Chief 才会在私下起草时参考。'}</small>
      {error&&<div role="alert" className="cc-error">{error}</div>}
      {week&&<>
        <div className="cw-line cw-range">
          <div>
            <b>{enabled?'已选 '+week.count+' 段会话':'选择值得回顾的工作对话'}</b>
            <small>{week.folders?(individual?'包含该 Bot 后续单聊和独立任务':'另含 '+week.folders+' 个全选工作区的新会话'):'仅限手动勾选的会话'} · 排除私人会话</small>
          </div>
          {enabled&&<label className="cc-row"><input type="checkbox" checked={week.auto} disabled={busy}
            onChange={e=>run('weeklyAuto',{enabled:e.target.checked})}/>每周一自动整理上周</label>}
          <button className={enabled?'cc-outline':'cc-primary'} disabled={busy} onClick={()=>select(true)}>{enabled?'调整范围':'选择回顾范围'}</button>
        </div>
        {enabled&&<div className="cw-line">
          <div><b>本周　{week.range}</b>
            <small>{week.auto?(target?'已开启 · 打开 DSH 后补查上周':'已开启 · 登录后补查上周')+' · 按 DSH 主机时间计算':'仅手动扫描 · 按 DSH 主机时间计算'}</small>
          </div>
          <div className="cc-row"><button className="cc-outline" disabled={busy} onClick={()=>scan(true)}>回顾上周</button>
            <button disabled={busy} className="cc-primary" onClick={()=>scan(false)}>{busy?'处理中…':'扫描本周'}</button></div>
        </div>}
        {last&&<small role="status">最近回顾　{last.range} · 读取 {last.readCount} 段 · 新增 {last.added} 条
          {!!last.skipped&&' · 跳过或不可读 '+last.skipped+' 项'}{!!last.undated&&' · 无时间记录 '+last.undated+' 条'}
          {!!last.overflow&&' · 待确认列表已满，处理后请重新扫描'}</small>}
        <div className="cc-row cw-tabs">
          <button aria-pressed={!kept} onClick={()=>tab(false)}>待确认　{week.pending.length}</button>
          <button aria-pressed={kept} onClick={()=>tab(true)}>已保留　{week.rules.length}</button>
        </div>
        {!rows.length&&<div className="cw-empty">{kept?'还没有保留的规则':enabled?'暂无待确认的规则。可以扫描本周或回顾上周。':'选好范围后，可先手动扫描本周。'}</div>}
        {rows.map(row=><Rule key={row.id} {...{row,kept,busy,decide}}/>)}
      </>}
    </section>
  }
}
