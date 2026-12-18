// Read just the first worksheet and its strings. Limit both compressed input
// and actual expanded bytes. Never insert XML as HTML or evaluate formulas.
const limit=3*1024*1024
const decoder=new TextDecoder('utf-8',{fatal:true})
function archive(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true)
  let e=bytes.length-22
  while(e>=0&&e>=bytes.length-65557&&u32(e)!==0x06054b50)e--
  if(e<0||u32(e)!==0x06054b50||u16(e+10)>2048)throw Error()
  let cursor=u32(e+16)
  const files=new Map()
  for(let n=u16(e+10);n>0;n--){
    if(u32(cursor)!==0x02014b50)throw Error()
    const length=u16(cursor+28)
    const name=decoder.decode(bytes.subarray(cursor+46,cursor+46+length))
    files.set(name,cursor)
    cursor+=46+length+u16(cursor+30)+u16(cursor+32)
  }
  return async name=>{
    const pos=files.get(name)
    if(pos===undefined)return null
    const size=u32(pos+24),compressed=u32(pos+20),method=u16(pos+10)
    const local=u32(pos+42)
    if(size>limit||u16(pos+8)&1||u32(local)!==0x04034b50||![0,8].includes(method))throw Error()
    const start=local+30+u16(local+26)+u16(local+28)
    if(start+compressed>e)throw Error()
    const data=bytes.subarray(start,start+compressed)
    let xml
    if(method===0){
      if(data.length!==size)throw Error()
      xml=decoder.decode(data)
    }else{
      const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
      const result=new Uint8Array(size)
      let i=0
      try{
        for(;;){
          const {done,value}=await reader.read()
          if(done)break
          result.set(value,i)
          i+=value.length
        }
      }finally{await reader.cancel()}
      if(i!==size)throw Error()
      xml=decoder.decode(result)
    }
    if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml)||xml.split('<',100001).length>100000)throw Error()
    const doc=new DOMParser().parseFromString(xml,'application/xml')
    if(doc.querySelector('parsererror'))throw Error()
    return doc
  }
}

export async function sheetPreview(bytes){
  const read=archive(bytes)
  const book=await read('xl/workbook.xml')
  const sheet=book?.querySelector('sheet:not([state]),sheet[state="visible"]')
  if(!sheet)throw Error()
  const rel=await read('xl/_rels/workbook.xml.rels')
  const link=Array.from(rel?.getElementsByTagName('Relationship')||[]).find(x=>x.getAttribute('Id')===sheet.getAttribute('r:id'))
  const path=link?.getAttribute('Target')?.replace(/^\/?xl\//,'')
  if(!/^worksheets\/[^/]+\.xml$/.test(path))throw Error()
  const doc=await read('xl/'+path)
  const strings=await read('xl/sharedStrings.xml')
  const shared=Array.from(strings?.getElementsByTagName('si')||[],x=>x.textContent)
  const rows=[]
  let cols=0,chars=0,truncated=false
  for(const row of doc.querySelectorAll('sheetData > row')){
    if(row.getAttribute('hidden')==='1')continue
    if(rows.length===100){truncated=true;break}
    const cells=[]
    for(const c of row.getElementsByTagName('c')){
      const ref=c.getAttribute('r')?.match(/^[A-Z]{1,3}/)?.[0]
      const col=ref?Array.from(ref).reduce((v,k)=>v*26+k.charCodeAt(0)-64,0)-1:cells.length
      if(col>=30){truncated=true;continue}
      const raw=c.querySelector('v')?.textContent||''
      const type=c.getAttribute('t')
      const text=type==='s'?(shared[Number(raw)]||''):type==='inlineStr'?c.querySelector('is')?.textContent||'':raw
      if(text.length>500)truncated=true
      cells[col]=text.slice(0,500)
      chars+=cells[col].length
      if(chars>200000)throw Error()
    }
    cols=Math.max(cols,cells.length)
    rows.push(cells)
  }
  return {name:sheet.getAttribute('name'),rows,cols,truncated}
}
