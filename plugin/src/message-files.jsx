import {fileReferences} from './file-references.js'
import {sheetPreview} from './sheet.js'

const images={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'}
const textFile=/^(?:mdx?|markdown|txt|csv|tsv|log|jsonl?|ya?ml|toml|xml|html?|css|js|mjs|ts|tsx|jsx|py|go|java|rs|sql|sh)$/

export function fileUI(React,Icon,Tool,{local,attachment,download,size}){
  const {useRef,useState,useEffect}=React
  const photo=m=>['image/png','image/jpeg','image/webp'].includes(m?.mime)
  // Prefer revocable blob URLs. A desktop webview may reject them even
  // when the authenticated download succeeded. Reuse those exact bytes.
  function Picture({src,blob,alt,failed}){
    const [inline,setInline]=useState('')
    const [fallback,start]=useState(false)
    useEffect(()=>{
      if(!fallback)return
      const reader=new FileReader()
      reader.onload=()=>setInline(reader.result)
      reader.onerror=()=>setInline(null)
      reader.readAsDataURL(blob)
      return ()=>reader.abort()
    },[fallback,blob])
    useEffect(()=>{if(inline===null)failed()},[inline,failed])
    if(fallback&&!inline)return <span>正在加载图片…</span>
    return <img src={inline||src} alt={alt} decoding="async"
      onError={()=>{if(fallback||blob.size>12*1024*1024)failed();else start(true)}}/>
  }
  function Thumbnail({entry,open}){
    const ref=useRef(null)
    const [src,setSrc]=useState('')
    const [attempt,retry]=useState(0)
    const {shared,path,name,alt}=entry
    useEffect(()=>{
      const request=new AbortController()
      const {signal}=request
      let url,started=false
      async function load(){
        if(started||signal.aborted)return
        started=true
        try{
          const blob=shared?await attachment(shared,signal):await local(path,signal)
          if(signal.aborted)return
          const type=shared?shared.mime:images[name.split('.').pop().toLowerCase()]
          const image=blob.slice(0,blob.size,type)
          url=URL.createObjectURL(image)
          setSrc({url,blob:image})
        }catch{if(!signal.aborted)setSrc(null)}
      }
      const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(rows=>{
        if(rows.some(row=>row.isIntersecting)){observer.disconnect();void load()}
      },{rootMargin:'160px'}):null
      if(observer)observer.observe(ref.current)
      else void load()
      return ()=>{observer?.disconnect();request.abort();if(url)URL.revokeObjectURL(url)}
    },[shared?.seq,shared?.mime,path,name,attempt])
    return <button type="button" className="cc-thumbnail" ref={ref}
      aria-label={(src===null?'重试图片 ':'放大图片 ')+name}
      onClick={()=>{if(src===null){setSrc('');retry(n=>n+1)}else if(src)open(entry)}}>
      {src?<Picture key={src.url} src={src.url} blob={src.blob} alt={alt||name} failed={()=>setSrc(null)}/>:
        <span>{src===null?'图片加载失败，点击重试':'正在加载图片…'}</span>}
    </button>
  }
  function Preview({file,close}){
    const ref=useRef()
    const [data,show]=useState(null)
    const [actual,setActual]=useState(false)
    useEffect(()=>{
      const dialog=ref.current
      const request=new AbortController()
      const {signal}=request
      let url
      async function load(){
        const blob=file.shared?await attachment(file.shared,signal):await local(file.path,signal)
        if(signal.aborted)return
        const ext=file.name.split('.').pop().toLowerCase()
        const image=photo(file.shared)?file.shared.mime:images[ext]
        if(image&&(!file.shared||image===file.shared.mime)){
          const picture=blob.slice(0,blob.size,image)
          url=URL.createObjectURL(picture)
          show({url,blob:picture})
        }else if(textFile.test(ext)){
          const head=await blob.slice(0,256*1024).text()
          if(head.includes('\u0000'))throw Error()
          show({text:head,truncated:blob.size>256*1024})
        }else if(ext==='xlsx'){
          show({table:await sheetPreview(new Uint8Array(await blob.arrayBuffer()))})
        }else show({error:'暂不支持此格式的预览。'})
      }
      dialog.showModal()
      load().catch(e=>{if(!signal.aborted)show({error:e.userMessage||'无法预览，请检查文件格式、大小或访问权限。'})})
      return ()=>{request.abort();dialog.close();if(url)URL.revokeObjectURL(url)}
    },[file])
    const table=data?.table
    return <dialog className="cc-viewer" ref={ref} aria-label={'预览 '+file.name} onKeyDown={e=>e.stopPropagation()}
      onCancel={e=>{e.preventDefault();close()}}>
      <header className="cc-row"><Icon i="file"/><div className="cc-space"><b>{file.name}</b>
        <small title={file.path}>{file.shared?'会话附件':file.path}</small></div>
        {file.shared&&<Tool name={'下载原件 '+file.name} i="download" onClick={()=>download(file.shared)}/>}
        <Tool name="关闭文件预览" i="close" onClick={close}/></header>
      <div className="cc-view-content">
        {!data&&<p>正在读取文件…</p>}
        {data?.error&&<p role="alert">{data.error}{file.shared?' 可以下载原件。':''}</p>}
        {data?.url&&<button className="cc-zoom" type="button" aria-pressed={actual}
          title={actual?'适应窗口':'原始大小'} onClick={()=>setActual(!actual)}>
          <Picture key={data.url} src={data.url} blob={data.blob} alt={file.name} failed={()=>show({error:'图片加载失败。'})}/>
        </button>}
        {data?.text!==undefined&&<><pre>{data.text||'空文件'}</pre>{data.truncated&&<small>仅显示前 256 KiB。</small>}</>}
        {table&&<><p>{table.name} · 仅显示单元格内容{table.truncated?'，已截断':''}</p>
          <table><tbody>{table.rows.map((row,i)=><tr key={i}>{Array.from({length:table.cols},(_,j)=><td key={j}>{row[j]}</td>)}</tr>)}</tbody></table></>}
      </div>
    </dialog>
  }
  return function MessageFiles({text='',shared,own=false}){
    const [file,open]=useState(null)
    const chunks=[]
    let pos=0
    const link=(entry,key)=><button type="button" key={key} className="cc-file-link"
      title={entry.shared?'预览会话附件 · '+entry.name:'在当前 DSH 会话中预览 · '+entry.path}
      onClick={()=>open(entry)}><Icon i="file"/><span>{entry.name}</span></button>
    let embedded=false
    for(const ref of fileReferences(text,{images:true})){
      const match=shared?.filename===ref.name
      // A colleague's machine path is not permission to open a local namesake.
      if(!match&&!own)continue
      const entry={...ref,shared:match?shared:null}
      chunks.push(text.slice(pos,ref.start))
      if(ref.kind==='image'&&(match?photo(shared):own)){
        embedded=embedded||match
        chunks.push(<Thumbnail key={ref.start+':'+(match?shared.seq:ref.path)} entry={entry} open={open}/>)
      }else chunks.push(link(entry,ref.start))
      pos=ref.end
    }
    return <>{chunks}{text.slice(pos)}
      {photo(shared)&&!embedded&&<Thumbnail key={'photo'+shared.seq} entry={{shared,name:shared.filename}} open={open}/>}
      {shared&&<div className="cc-file cc-row"><div className="cc-space">
        {link({shared,name:shared.filename},'attachment')}<small>{size(shared.size)}</small>
      </div><Tool i="download" name={'下载 '+shared.filename} onClick={()=>download(shared)}/></div>}
      {file&&<Preview file={file} close={()=>open(null)}/>}
    </>
  }
}
