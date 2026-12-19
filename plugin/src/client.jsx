import {fileUI} from './message-files.jsx'
import {initializeUI} from './studio.jsx'
import {reviewUI} from './weekly.jsx'
import studioCss from './studio.css'
import {service,endpoint} from './service.js'
import css from './style.css'
import {name as id} from '../package.json'

window.__ModuleLoader__.load({id,factory(require){
  const React=require('react')
  const {useState,useEffect,useLayoutEffect,useRef,useSyncExternalStore}=React
  const {createPortal}=require('react-dom')
  const panel='yangyuchen-chiefchat'
  const store=service()
  const {set,api}=store
  const useChat=()=>useSyncExternalStore(store.subscribe,store.get)
  let ctx
  const show=(patch={})=>{set({side:'',error:'',...patch});ctx.layout.selectPanel(panel)}
  const report=e=>{if(e.name!=='AbortError')set({error:e.status?e.message:'请求未完成，请检查网络后重试。'})}
  const run=async fn=>{set({error:''});try {await fn()}catch(e){report(e)}}
  const who=(db,u)=>db.contacts.find(c=>c.id===u)?.name||u
  const title=(db,r)=>r.title||who(db,r.members.find(x=>x!==db.me))
  const stamp=n=>new Date(n).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
  const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'
  const paths={
    file:'M5 3h9l5 5v13H5z M14 3v6h5',chat:'M4 4h16v12H9l-5 4z M8 9h8m-8 3h5',plus:'M12 5v14M5 12h14',close:'M6 6l12 12M18 6 6 18',
    group:'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 20q0-6 7-6t7 6M16 5q6 3 0 6m3 4q3 1 3 5',
    shield:'M12 3l8 3v6q0 5-8 9-8-4-8-9V6z M8 12l3 3 5-6',
    attach:'M8 13l7-7a3 3 0 1 1 4 4L9 20a5 5 0 0 1-7-7L13 2M8 13a1.5 1.5 0 1 0 2 2l6-6',
    send:'M5 12l7-7 7 7M12 5v15',down:'M5 9l7 7 7-7',download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  }
  function Icon({i}){return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[i]}/></svg>}
  function Tool({name,i,onClick}){return <button className="cc-icon" type="button" aria-label={name} title={name} onClick={onClick}><Icon i={i}/></button>}
  function Avatar({text,group}){return <span className={'cc-avatar'+(group?' cc-team':'')}>{group?<Icon i="group"/>:Array.from(text)[0]}</span>}
  const Studio=initializeUI(React,Icon,Tool)
  const Weekly=reviewUI(React,Studio)
  const identity=db=>JSON.stringify([store.origin(),db.me])
  const localRpc=(account,target)=>async(method,params,signal)=>{
      const result=await ctx.get('connection').rpc.call(target?'/chiefchat-bot':'/chiefchat-local',method,{...params,account,target},signal?AbortSignal.any([signal,AbortSignal.timeout(180000)]):AbortSignal.timeout(70000))
      if(!result.ok)throw Error(result.error.message||'本机组件不可用，请重新启用插件。')
      return result.value
  }
  function Setup({db}){
    const rpc=localRpc(identity(db))
    return <Studio sessions={ctx.get('sessions')} rpc={rpc} exit={()=>set({side:''})}/>
  }
  function Sidebar(){
    const {data,room,offline}=useChat()
    const [fold,setFold]=useState({})
    const active=useSyncExternalStore(ctx.layout.panelInfo.subscribe,ctx.layout.panelInfo.getSnapshot).activePanelId===panel
    return <div className="cc cc-side">
      <div className="cc-row"><button className="cc-space cc-row" onClick={()=>show()}><Icon i="chat"/><b>团队通讯</b>
        {data&&<span className={'cc-presence'+(offline?' cc-off':'')}/>}</button>
        {data&&<Tool i="shield" name="接待设置" onClick={()=>show({side:'chief'})}/>}</div>
      {data&&[0,1].map(g=>{
        const list=data.rooms.filter(r=>r.grouped===g)
        return <div key={g}>
          <div className="cc-row"><button className="cc-row cc-space cc-muted" aria-expanded={!fold[g]} onClick={()=>setFold({...fold,[g]:!fold[g]})}><Icon i="down"/>{g?'同事群聊':'同事单聊'} · {list.length}</button>
            <Tool i="plus" name={g?'创建群聊':'发起单聊'} onClick={()=>show({side:g?'group':'person'})}/></div>
          {!fold[g]&&list.map(r=><button className="cc-contact cc-row" aria-current={active&&room===r.id?'page':undefined} onClick={()=>show({room:r.id})} key={r.id}>
            <Avatar text={title(data,r)} group={r.grouped}/><span className="cc-space">{title(data,r)}
              <small>{r.preview?.body||r.preview?.filename||'开始聊天'}</small></span>{r.unread>0&&<span className="cc-count">{r.unread}</span>}</button>)}
        </div>
      })}
    </div>
  }
  // Rooms live on the team server. Jump to them without creating model sessions
  // or writing conversation content into the user's DSH session history.
  function TeamIndex(){
    const {data,room}=useChat()
    const active=useSyncExternalStore(ctx.layout.panelInfo.subscribe,ctx.layout.panelInfo.getSnapshot).activePanelId===panel
    if(!data?.rooms.length)return null
    return <details className="cc cc-index">
      <summary>团队会话 · {data.rooms.length}</summary>
      {data.rooms.map(r=><button key={r.id} className="cc-row" aria-current={active&&room===r.id?'page':undefined}
        onClick={()=>show({room:r.id})}><Icon i={r.grouped?'group':'chat'}/>
        <span className="cc-space">{title(data,r)}</span>{r.unread>0&&<span className="cc-count">{r.unread}</span>}</button>)}
    </details>
  }
  // A saved endpoint is not a login. Leave the workspace column alone until
  // the first successful sync, including while credentials are being checked.
  const hasTeam=()=>store.get().data!==null
  function Layer({wide,children}){
    const signedIn=useSyncExternalStore(store.subscribe,hasTeam)
    const visible=wide&&signedIn
    const anchor=useRef(null)
    const [column,setColumn]=useState(null)
    useLayoutEffect(()=>{
      if(!visible)return
      const box=anchor.current?.closest('[data-slot="sidebar"]')||anchor.current?.closest('[data-slot="sidebar.session.action"]')?.parentElement?.parentElement
      if(!box)return
      const locate=()=>box.querySelector('[data-slot="sidebar.workspaces"]')?.parentElement
      let node=locate()
      setColumn(node)
      const obs=new MutationObserver(()=>{if(node&&box.contains(node))return;node=locate();setColumn(node)})
      obs.observe(box,{childList:true,subtree:true})
      return ()=>obs.disconnect()
    },[visible])
    return <><span ref={anchor} style={{display:'contents'}}>{children}</span>{visible&&column&&createPortal(<><Sidebar/><TeamIndex/></>,column)}</>
  }
  function Login(){
    const {connecting}=useChat()
    const [base,address]=useState(endpoint)
    const [code,update]=useState('')
    return <form className="cc-login cc-stack" onSubmit={e=>{e.preventDefault();store.login(base,code)}}>
      <span className="cc-logo"><Icon i="chat"/></span>
      <h2>连接团队通讯</h2>
      <p>使用管理员提供的服务地址和个人接入码登录。</p>
      <label>服务地址<input type="url" required value={base} placeholder="https://chat.example.com" onChange={e=>address(e.target.value)}/></label>
      <label>个人接入码<input type="password" autoComplete="off" required value={code} placeholder="仅在当前窗口使用" onChange={e=>update(e.target.value)}/></label>
      <button className="cc-primary" disabled={connecting}>{connecting?'正在连接…':'连接团队'}</button>
      <small>仅保存服务地址。关闭或刷新后需重新登录，接入码不会写入插件配置。</small>
    </form>
  }
  function Create({db,group}){
    const [query,search]=useState('')
    const [name,rename]=useState('')
    const [people,pick]=useState([])
    const [busy,lock]=useState(false)
    const create=members=>run(async()=>{
      if(busy)return
      lock(true)
      try{
        const result=await api('rooms',{group,members,title:name})
        await store.refresh()
        show({room:result.id})
      }finally{lock(false)}
    })
    return <div className="cc-stack">
      {group&&<label>群聊名称<input value={name} maxLength={50} onChange={e=>rename(e.target.value)}/></label>}
      <input aria-label="搜索同事" placeholder="按姓名或工号查找" value={query} onChange={e=>search(e.target.value)}/>
      {group&&<small>选择至少两位同事，建群后成员固定。</small>}
      {db.contacts.filter(u=>u.active&&u.id!==db.me&&(u.name+' '+u.id).includes(query)).map(u=>
        <button key={u.id} disabled={busy} className="cc-row cc-person" aria-pressed={people.includes(u.id)} onClick={()=>group?pick(people.includes(u.id)?people.filter(p=>p!==u.id):[...people,u.id]):create([u.id])}>
          <Avatar text={u.name}/><span className="cc-space">{u.name}<small>{u.id}</small></span>{people.includes(u.id)&&'✓'}</button>)}
      {group&&<button className="cc-primary" disabled={busy||people.length<2||!name.trim()} onClick={()=>create(people)}>创建群聊 · {people.length+1} 人</button>}
    </div>
  }
  function Chief({db}){
    const [rules,edit]=useState(db.rules)
    const [share,toggle]=useState(db.shareGroup)
    const save=()=>run(async()=>{await api('chief',{rules,shareGroup:share});await store.refresh();set({side:''})})
    return <div className="cc-stack">
      <button className="cc-outline" onClick={()=>set({side:'studio'})}>创建自己的数字分身-初始化</button>
      <div className="cc-note"><b>只回答你批准的问题</b><p>问题完全匹配时，Chief 才能发送下方答案。无法操作电脑、读取私人 Bot 或处理附件。</p></div>
      <label className="cc-row"><input type="checkbox" checked={share} onChange={e=>toggle(e.target.checked)}/>允许群内点名时使用</label>
      {rules.map((r,i)=><div key={i} className="cc-rule cc-stack">
        <div className="cc-row"><b className="cc-space">公开问答 {i+1}</b><button onClick={()=>edit(rules.filter((_,n)=>n!==i))}>移除</button></div>
        <label>问题<input value={r.q} maxLength={200} onChange={e=>edit(rules.map((v,n)=>n===i?{...v,q:e.target.value}:v))}/></label>
        <label>允许发送的答复<textarea rows={3} maxLength={1200} value={r.a} onChange={e=>edit(rules.map((v,n)=>n===i?{...v,a:e.target.value}:v))}/></label>
      </div>)}
      <button className="cc-outline" disabled={rules.length>=40} onClick={()=>edit([...rules,{q:'',a:''}])}>＋ 添加问答</button>
      <small>问答保存在团队服务器，适用于所有同事。保存将暂停所有会话的自动代答。仅填写可以公开的内容。</small>
      <button className="cc-primary" onClick={save}>保存并暂停自动代答</button>
    </div>
  }
  function Private({db,put,initial}){
    const [question,change]=useState(initial||'')
    const [style,prefer]=useState('简短、友好，不确定的内容先向我确认。')
    const [answer,display]=useState('')
    const [busy,lock]=useState(false)
    const [error,warn]=useState('')
    const ask=async()=>{
      lock(true);warn('');display('')
      try{
        const result=await ctx.get('connection').rpc.call('/chiefchat-local','draft',{question,style,account:identity(db)},AbortSignal.timeout(65000))
        if(!result.ok)return warn(result.error.message)
        const text=result.value.text||db.rules.find(r=>r.q===question.trim())?.a
        if(text)display(text)
        else warn('本机未配置模型，也没有匹配的公开问答。请在 DSH 主机设置 CHIEFCHAT_LOCAL_MODEL。')
      } catch {warn('起草失败。请检查本机模型与 DSH 连接。')}
      finally{lock(false)}
    }
    return <div className="cc-stack">
      <div className="cc-note"><b>仅本人可见</b><p>下方内容和已保存的 Chief 档案会交给 DSH 主机上的本地模型。未配置时仅查自己的公开问答。不会读取附件或执行操作。</p></div>
      <label>回复偏好<textarea rows={2} maxLength={600} value={style} onChange={e=>prefer(e.target.value)}/></label>
      <label>私下提问<textarea rows={5} maxLength={4000} value={question} onChange={e=>change(e.target.value)}/></label>
      <button className="cc-primary" disabled={busy||!question.trim()} onClick={ask}>{busy?'起草中…':'仅问本机'}</button>
      {error&&<p>{error}</p>}
      {answer&&<><div className="cc-rule" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><MessageFiles text={answer} own/></div>
        <button className="cc-outline" onClick={()=>put(answer)}>放入外发草稿</button><small>请核对内容，发送后对方会看到本人身份。</small></>}
    </div>
  }
  const attachment=(m,signal)=>api('files/'+m.seq,null,true,signal)
  const MessageFiles=fileUI(React,Icon,Tool,{
    attachment,size,
    download:m=>run(async()=>{
      const address=URL.createObjectURL(await attachment(m))
      const a=document.createElement('a')
      a.href=address;a.download=m.filename;document.body.append(a);a.click();a.remove()
      setTimeout(()=>URL.revokeObjectURL(address),30000)
    }),
    async local(path,signal){
      const id=Object.values(ctx.get('sessions').list.getSnapshot().byId).find(s=>s.retainedBy?.mainView)?.id
      if(!id)throw Object.assign(Error(),{userMessage:'请先在 DSH 打开对应工作区的会话，再返回团队通讯预览本机文件。'})
      const result=await ctx.get('remote').workspaceFiles.readBytes(id,path,{},signal)
      if(!result.ok)throw Object.assign(Error(),{userMessage:'无法读取本机文件，请检查当前工作区、文件路径和访问权限。'})
      return new Blob([result.value.data])
    }
  })
  function Thread({db,r}){
    const path='rooms/'+r.id+'/'
    const {side}=useChat()
    const [question,ask]=useState('')
    const [rows,list]=useState([]),[more,hasMore]=useState(false)
    const [text,write]=useState(''),[file,attach]=useState(null),[target,mention]=useState(''),[reply,quote]=useState(null)
    const [busy,lock]=useState(false),[offlineError,setError]=useState(false)
    const field=useRef(),scroll=useRef(),bottom=useRef(true)
    const picker=useRef(),retry=useRef(null)
    const control=(action,extra={})=>api(path+'control',{action,...extra})
    const refresh=async()=>{await store.refresh()}
    useEffect(()=>{
      if(side==='studio')return
      let live=true
      api(path+'messages').then(({items,more})=>{
        if(!live)return
        list(old=>[...old.filter(v=>v.seq<(items[0]?.seq??0)),...items])
        hasMore(more)
        setError(false)
        if(r.unread && items.length && document.visibilityState==='visible')control('read',{seq:items.at(-1).seq}).catch(report)
      }).catch(e=>{if(live){setError(true);report(e)}})
      const read=()=>{if(document.visibilityState==='visible'&&r.unread&&r.last) control('read',{seq:r.last}).catch(report)}
      document.addEventListener('visibilitychange',read)
      return ()=>{live=false;document.removeEventListener('visibilitychange',read)}
    },[db.rev,side==='studio'])
    useLayoutEffect(()=>{if(scroll.current&&bottom.current)scroll.current.scrollTop=scroll.current.scrollHeight},[rows])
    const previous=()=>run(async()=>{
      const {items,more}=await api(path+'messages?before='+rows[0].seq)
      bottom.current=false
      list(old=>[...items.filter(v=>v.seq<old[0].seq),...old]);hasMore(more)
    })
    const act=(m,action)=>run(async()=>{
      await control(action,{seq:m.seq})
      if(action==='take'){quote(m);field.current?.focus()}
      await refresh()
    })
    const choose=f=>{
      if(!f||busy)return
      if(f.size>12582912||!f.size)return set({error:'附件大小须在 1 字节和 12 MiB 之间。'})
      attach(f);set({error:''})
    }
    const send=()=>run(async()=>{
      if(busy||(!text.trim()&&!file))return
      lock(true)
      try{
        const key=JSON.stringify([text,target,reply?.seq])
        if(retry.current?.key!==key || retry.current?.file!==file){
          const client=Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')
          retry.current={client,key,file}
        }
        const payload={body:text.trim(),target,reply:reply?.seq,client:retry.current.client}
        let body=payload
        if(file){
          body=new FormData()
          body.set('message',JSON.stringify(payload))
          body.set('file',file)
        }
        await api(path+'messages',body)
        write('');quote(null);attach(null);mention('');retry.current=null
        bottom.current=true
        await refresh()
      }finally{lock(false);field.current?.focus()}
    })
    const confirmAuto=()=>run(async()=>{
      if(!r.auto && !window.confirm('开启后，即使关闭 DSH，服务器也会在 5 秒后以 Chief 身份回复匹配的公开问答。确认开启？'))return
      await control('auto',{on:!r.auto});await refresh()
    })
    return <><div className="cc-thread">
      <div className="cc-row cc-toolbar"><Avatar text={title(db,r)} group={r.grouped}/>
        <div className="cc-space"><b>{title(db,r)}</b><small>{r.grouped?r.members.map(x=>who(db,x)).join('、'):'工号 '+r.members.find(x=>x!==db.me)}</small></div>
        <button className="cc-row cc-auto" title="仅命中已批准的公开问答才会代答" aria-pressed={!!r.auto} onClick={confirmAuto}>自动代答<span/></button>
        <button onClick={()=>{ask('');set({side:'private'})}}>私下问</button>
        <Tool name="Chief 接待设置" i="shield" onClick={()=>set({side:'chief'})}/>
      </div>
      <div ref={scroll} className="cc-feed" onScroll={e=>{const s=e.currentTarget;bottom.current=s.scrollHeight-s.scrollTop-s.clientHeight<50}}>
        <div className="cc-width">
          {more&&rows.length>0&&<button className="cc-center" onClick={previous}>更早的消息</button>}
          {offlineError&&<button className="cc-center" onClick={()=>run(refresh)}>重试加载</button>}
          {!rows.length&&!offlineError&&<div className="cc-empty"><Avatar text={title(db,r)} group={r.grouped}/><h3>{title(db,r)}</h3><p>开始对话，或发送图片和文件。</p></div>}
          {rows.map(m=>{
            const original=rows.find(x=>x.seq===m.reply)
            return <div key={m.seq} className={'cc-message'+(m.sender===db.me?' cc-mine':'')}>
              <div className="cc-row cc-meta">{who(db,m.sender)}<span className={m.kind==='chief'?'cc-chip':''}>{m.kind==='chief'?'Chief 代答':'本人'}</span><small>{stamp(m.at)}</small></div>
              {m.reply&&<small className="cc-quote">回复 · {original?.body?.slice(0,65)||original?.filename||'#'+m.reply}</small>}
              <div className="cc-bubble">{!!r.grouped&&m.target&&<b>@{who(db,m.target)}的 Chief </b>}<MessageFiles text={m.body} own={m.sender===db.me&&m.kind==='human'} shared={m.filename?m:null}/></div>
              {!!m.pending&&<>
                {m.approved&&<small>{m.due?'即将代答':'授权答复'} · {m.approved}</small>}
                <div className="cc-row cc-ops">
                  {m.approved&&!m.due&&<button onClick={()=>act(m,'answer')}>让 Chief 回答</button>}
                  <button onClick={()=>act(m,'take')}>{m.due?'本人接管':'本人回复'}</button>
                  {m.body&&<button onClick={()=>{ask(m.body);set({side:'private'})}}>私下问</button>}
                  <button onClick={()=>act(m,'ignore')}>忽略</button>
                </div></>}
            </div>
          })}
        </div>
      </div>
      <div className="cc-width cc-bottom">
        <div className="cc-compose" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();choose(e.dataTransfer.files[0])}}>
          {reply&&<div className="cc-row cc-meta"><span className="cc-space">回复 · {reply.body||reply.filename}</span><Tool name="取消回复" i="close" onClick={()=>quote(null)}/></div>}
          {file&&<div className="cc-row cc-meta"><Icon i="attach"/><span className="cc-space">{file.name} · {size(file.size)}</span><Tool name="移除附件" i="close" onClick={()=>attach(null)}/></div>}
          <textarea rows={2} aria-label="消息" ref={field} value={text} disabled={busy} maxLength={4000} placeholder="发送消息，或粘贴截图、拖入文件" onChange={e=>write(e.target.value)}
            onPaste={e=>{const f=e.clipboardData.files[0];if(f){e.preventDefault();choose(f)}}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();send()}}}/>
          <div className="cc-row">
            <input ref={picker} hidden aria-label="选择文件" type="file" onChange={e=>{choose(e.target.files[0]);e.target.value=''}}/>
            <Tool i="attach" name="图片或文件" onClick={()=>picker.current.click()}/>
            {r.grouped?<select aria-label="点名分身" value={target} disabled={busy} onChange={e=>mention(e.target.value)}>
              <option value="">@ 指定 Chief</option>{r.members.filter(x=>x!==db.me).map(x=><option key={x} value={x}>{who(db,x)} · {x}</option>)}</select>:<small>本人发送</small>}
            <span className="cc-space"/><small>12 MiB</small>
            <button className="cc-primary cc-row" onClick={send} disabled={busy||(!file&&!text.trim())}><Icon i="send"/>{busy?'发送中':'发送'}</button>
          </div>
        </div>
      </div>
    </div>
    {side==='private'&&<aside className="cc-aside cc-private"><div className="cc-row cc-top"><b className="cc-space">私下问 · 起草回复</b><Tool i="close" name="关闭私下问" onClick={()=>set({side:''})}/></div>
      <div className="cc-drawer"><Private db={db} key={question} initial={question} put={answer=>{write(t=>(t?t+'\n'+answer:answer).slice(0,4000));set({side:''});field.current?.focus()}}/></div></aside>}</>
  }
  function Panel(){
    const {data,side,room,error,offline}=useChat()
    const current=data?.rooms.find(r=>r.id===room)
    const setup=data&&side==='studio'
    const close=()=>set({side:'',error:''})
    return <div className="cc cc-root" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')close()}}>
      <div className="cc-main" style={setup?{display:"none"}:undefined}>
        <div className="cc-row cc-top"><span className="cc-space"><b>团队通讯</b>{data&&'   /   '+data.name+' · '+data.me}</span>
          {data&&<><button className="cc-init" onClick={()=>show({side:'studio'})}><Icon i="shield"/>我的 Chief</button><button onClick={()=>show({side:'person'})}>发起单聊</button><button onClick={()=>show({side:'group'})}>建群</button><button onClick={()=>store.logout()}>退出</button></>}
          <Tool i="close" name="返回 DSH" onClick={()=>ctx.layout.selectPanel(null)}/></div>
        {data&&offline&&<div className="cc-error">与服务断开，正在重连…</div>}
        {!data?<Login/>:current?<Thread key={current.id} db={data} r={current}/>:<div className="cc-empty">
          <span className="cc-logo"><Icon i="group"/></span><h2>你好，{data.name}</h2><p>从通讯录选择一位同事，或创建工作群。</p>
          <button className="cc-primary" onClick={()=>show({side:'person'})}>选择同事</button><button className="cc-outline" onClick={()=>show({side:'studio'})}>创建自己的数字分身-初始化</button></div>}
      </div>
      {setup&&<Setup db={data}/>}
      {data&&!setup&&side&&side!=='private'&&<aside className="cc-aside"><div className="cc-row cc-top"><b className="cc-space">{{chief:'Chief 接待设置',person:'发起单聊',group:'创建群聊'}[side]}</b>
        <Tool i="close" name="关闭侧栏" onClick={close}/></div><div className="cc-drawer">{side==='chief'?<Chief db={data}/>:<Create key={side} group={side==='group'} db={data}/>}</div></aside>}
      {error&&<div role="alert" className="cc-error cc-toast cc-row">{error}<Tool name="关闭提示" i="close" onClick={()=>set({error:''})}/></div>}
    </div>
  }
  function Options({close}){
    const {data}=useChat()
    return <div className="cc cc-stack"><h2>团队通讯</h2><p>{data?data.name+' · '+data.me:'连接内网 ChiefChat 服务，收发同事消息。'}</p>
      <button className="cc-primary" onClick={()=>{close?.();show({side:data?'chief':''})}}>{data?'Chief 接待设置':'连接团队'}</button></div>
  }
  // The composed client contributes this tab without exposing local Bot data to the team service.
  function TeamDashboard(){
    const {data,offline,weeklyVersion}=useChat()
    const rooms=data?.rooms??[]
    const groups=rooms.filter(r=>r.grouped)
    const unread=rooms.reduce((sum,r)=>sum+(r.unread||0),0)
    return <div className="bt-board-grid">
      <section className="bt-board-box">
        <div className="bt-board-line"><strong>团队通讯</strong><span>{!data?'未连接':offline?'连接中断':'已连接'}</span></div>
        {data?<><div className="bt-board-rule"><span>同事单聊 {rooms.length-groups.length}　同事群聊 {groups.length}</span><b>未读 {unread}</b></div>
          {rooms.map(r=><div className="bt-board-rule" key={r.id}>
            <button className="bt-board-more" onClick={()=>show({room:r.id})}>{title(data,r)}</button>
            <span>{r.grouped?'群聊':'单聊'} · 未读 {r.unread||0}</span>
          </div>)}</>:<p>连接团队后可查看同事会话和未读消息。</p>}
        <div className="bt-board-tools">
          <button onClick={()=>show()}>{data?'打开团队通讯':'连接团队'}</button>
          {data&&<button onClick={()=>show({side:'person'})}>发起单聊</button>}
          {data&&<button onClick={()=>show({side:'group'})}>创建群聊</button>}
        </div>
      </section>
      <section className="bt-board-box">
        <strong>我的 Chief</strong>
        <p>本地 Bot 和群聊可独立使用。团队代答只使用你已批准的公开问答。</p>
        {data&&<div className="bt-board-tools">
          <button onClick={()=>show({side:'chief'})}>Chief 接待设置</button>
          <button onClick={()=>show({side:'studio'})}>创建自己的数字分身-初始化</button>
        </div>}
        {!data&&<small>连接团队后可导入 Markdown 初始化分身。本地 Bot 的每周回顾可直接使用。</small>}
      </section>
      <Weekly key={data?identity(data):'local'} account={data?identity(data):null} localRpc={localRpc} sessions={ctx.get('sessions')} revision={weeklyVersion}/>
    </div>
  }
  return {TeamDashboard,inject:['slots','layout','connection','sessions','remote','remote.workspaceFiles'],apply(context){
    ctx=context
    ctx.effect(()=>{
      const style=document.createElement('style')
      style.textContent=css+'\n'+studioCss;document.head.append(style)
      const add=(name,component,extra)=>ctx.slots.inject(name,()=>ctx.slots.register({name,id,registrant:id,...extra},component))
      const off=[add('main',Panel,{key:panel,priority:0}),add('sidebar.session.action',Layer,{}),add('settings.section',Options,{label:()=> '团队通讯',order:57})]
      const localChecks=new AbortController()
      const checkBots=async()=>{
        try{
          const updated=await localRpc(null,'all')('weeklyDueLocal',{},localChecks.signal)
          if(updated&&!localChecks.signal.aborted)set({weeklyVersion:Date.now()})
        }catch{ /* The Bot service may still be starting. */ }
      }
      checkBots()
      const botTimer=setInterval(checkBots,3600000)
      let account,controller,timer
      const watch=()=>{
        const db=store.get().data
        const next=db?identity(db):null
        if(next===account)return
        controller?.abort()
        clearInterval(timer)
        account=next
        if(!account)return
        controller=new AbortController()
        const {signal}=controller
        const check=async()=>{
          try{
            const updated=await localRpc(next)('weeklyDue',{},signal)
            if(updated&&!signal.aborted)set({weeklyVersion:Date.now()})
          }catch{ /* Retry on the next hourly check while signed in. */ }
        }
        check()
        timer=setInterval(check,3600000)
      }
      const unsubscribe=store.subscribe(watch)
      watch()
      return ()=>{
        unsubscribe();controller?.abort();clearInterval(timer)
        localChecks.abort();clearInterval(botTimer)
        if(ctx.layout.panelInfo.getSnapshot().activePanelId===panel)ctx.layout.selectPanel(null)
        for(const fn of off)fn()
        style.remove();store.logout()
      }
    })
  }}
}})
