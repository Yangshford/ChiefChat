// Optional owner-only draft assistant. No DSH session, tools or remote URL.
export const name='@yangyuchen/chiefchat'
export const inject=['connection']

export async function suggest(payload,signal,options=process.env) {
  const model=options.CHIEFCHAT_LOCAL_MODEL
  const port=Number(options.CHIEFCHAT_LOCAL_PORT||11434)
  if(!model || !Number.isInteger(port) || port<1 || port>65535) return null
  const {question,style}=payload
  if(typeof question!=='string'||!question.trim()||question.length>4000||typeof style!=='string'||style.length>600) throw Error()
  const result=await fetch('http://127.0.0.1:'+port+'/v1/chat/completions',{
    method:'POST',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model,stream:false,max_tokens:600,messages:[
      {role:'system',content:'只为本人起草同事回复。不要执行操作，不要虚构信息或作出承诺。只返回草稿文本。偏好：'+style},
      {role:'user',content:question}
    ]})
  })
  if(!result.ok) throw Error()
  const message=(await result.json()).choices?.[0]?.message
  if(message?.tool_calls || typeof message?.content!=='string' || !message.content.trim()) throw Error()
  return message.content.trim().slice(0,4000)
}
export function apply(ctx){
  ctx.connection.rpc.handle('/chiefchat-local',async(method,payload,signal,peer)=>{
    if(peer?.principal?.kind!=='owner'||method!=='draft')return {ok:false,error:{code:'chiefchat/forbidden',message:'仅限本人主动起草',details:{}}}
    try {return {ok:true,value:{text:await suggest(payload,signal)}}}
    catch {return {ok:false,error:{code:'chiefchat/model',message:'本机模型暂时不可用，请检查服务和模型名称。',details:{}}}}
  })
}
