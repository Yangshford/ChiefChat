const ID='chiefchat.endpoint'
export function endpoint(){
  try { return localStorage.getItem(ID)||'' } catch { return '' }
}
export function service(){
  let controller, token='',base='',generation=0
  const subs=new Set()
  const fresh=()=>({data:null,room:null,side:'',error:'',connecting:false,offline:false})
  let state=fresh()
  const set=patch=>{ state={...state,...patch};for(const fn of subs)fn() }
  const api=async(path,body,blob=false,signal)=>{
    const gen=generation
    const form=body instanceof FormData
    const r=await fetch(base+'/v1/'+path,{
      method:body?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      headers:{Authorization:'Bearer '+token,...(body&&!form?{'Content-Type':'application/json'}:{})},
      body:body?(form?body:JSON.stringify(body)):undefined,signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal
    })
    if(gen!==generation) throw new DOMException('Stopped','AbortError')
    if(!r.ok) throw Object.assign(Error((await r.json().catch(()=>null))?.error||'请求失败 '+r.status),{status:r.status})
    const result=await (blob?r.blob():r.json())
    if(gen!==generation) throw new DOMException('Stopped','AbortError')
    return result
  }
  const logout=(error='')=>{
    generation++;controller?.abort();token='';set({...fresh(),error})
  }
  async function watch(gen){
    let pause=1000
    while(gen===generation){
      try{
        const result=await api('sync?since='+(state.data?.rev??-1))
        if(gen!==generation)return
        if(result.rooms) {
          const selected=state.room??result.rooms[0]?.id
          set({data:result,connecting:false,offline:false,room:selected})
        } else if(state.offline) set({offline:false})
        pause=1000
      } catch(e){
        if(gen!==generation)return
        if(!state.data || e.status===401 || e.status===403) return logout(e.status?e.message:'连接失败，请检查服务地址、证书和网络。')
        set({offline:true})
        await new Promise(resolve=>setTimeout(resolve,pause))
        pause=Math.min(15000,pause*2)
      }
    }
  }
  return {api,set,logout,origin:()=>base,get:()=>state,subscribe(fn){subs.add(fn);return ()=>subs.delete(fn)},
    login(address,code){
      try{
        const url=new URL(address.trim())
        if(url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw Error()
        if(url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error()
        base=url.origin
      }catch{return set({error:'请输入 HTTPS 服务根地址。本机测试可用 http://127.0.0.1:8787'})}
      if(!/^[\w-]{43}$/.test(code.trim()))return set({error:'接入码格式不正确，请向管理员获取。'})
      logout()
      controller=new AbortController()
      token=code.trim()
      try{localStorage.setItem(ID,base)}catch{}
      set({connecting:true})
      watch(generation)
    },
    async refresh(){
      const result=await api('sync')
      if(!state.data || state.data.rev<=result.rev) set({data:result,offline:false})
    }
  }
}
