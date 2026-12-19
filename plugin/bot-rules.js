import {studio} from './studio.js'
import {catalog} from './sources.js'

// Never infer ownership from a path. Many Bots share one workspace.
export function botScopes(rt){
  function targets(){
    return [{id:'all',name:'所有 Bot · 通用'},...Object.values(rt.state.bots)
      .map(bot=>({id:'bot:'+bot.id,name:bot.name}))]
  }
  function owns(target,sid){
    if(target==='all')return !rt.isTeamSession(sid)
    const id=target.slice(4),bot=rt.botOf(id)
    if(!bot||!sid||rt.selfOf(sid)!==id)return false
    const matches=item=>item.sessionId===sid||item.segments?.some(s=>s.sessionId===sid)
    return rt.chatOf(id)===sid||matches(bot)||!!bot.tasks?.some(task=>!task.roomId&&matches(task))
  }
  function filter(target,result){
    const list=result.list.filter(row=>row.kind==='DSH'?owns(target,row.source):target==='all')
    return {...result,list:list.map(row=>{
      if(row.kind!=='DSH')return row
      return {...row,workspaceKey:target==='all'?row.workspaceKey:target,
        async read(period){
          if(!owns(target,row.source))throw Error('会话归属已变化')
          return row.read(period)
        }}
    })}
  }
  return {targets,filter,owns}
}

export function installPreferences(rt,options={}){
  const {ctx}=rt
  const scopes=botScopes(rt)
  const local=studio(ctx,{...options,targets:scopes.targets,
    scan:async(ctx,kind,signal,target)=>{
      const result=options.scan?await options.scan(ctx,kind,signal):
        await catalog(ctx,kind,signal,undefined,undefined,target!=='all'?sid=>scopes.owns(target,sid):undefined)
      return scopes.filter(target,result)
    }})
  ctx.effect(()=>ctx.systemPrompt.section({
    name:'chiefchat-owner-preferences',order:10310,interpolate:false,
    text:context=>{
      const id=rt.selfOf(context?.agent?.id)
      if(!id||!rt.botOf(id))return ''
      try{return local.preferences(id)}catch{return ''}
    }
  }),'chiefchat: owner-approved Bot preferences')
  ctx.connection.rpc.handle('/chiefchat-bot',async(method,payload,signal,peer)=>{
    if(peer?.principal?.kind!=='owner')return {ok:false,error:{code:'chiefchat/forbidden',message:'仅限 DSH 所有者使用',details:{}}}
    try{return {ok:true,value:await local.call(method,payload,signal)}}
    catch(e){return {ok:false,error:{code:'chiefchat/review',message:e.safe?e.message:'无法读取 Bot 回顾，请重试。',details:{}}}}
  })
}
