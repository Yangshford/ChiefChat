export async function markdownDraft(file){
  if(!/\.(md|markdown)$/i.test(file.name)||file.size>128*1024)throw Error('请选择不超过 128 KiB 的 .md 或 .markdown 文件')
  let text
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).trim()}
  catch{throw Error('请使用 UTF-8 编码的 Markdown 文件')}
  if(!text||text.includes('\0'))throw Error('文件为空或包含二进制内容')
  return text
}

export function counts(rows,selected){
  let total=0,on=0
  for(const row of rows)if(!row.private){total++;if(selected.has(row.id))on++}
  return {total,on,all:!!total&&total===on,some:on>0&&on<total}
}
export function change(rows,selected,on){
  const next=new Set(selected)
  for(const r of rows){
    if(r.private||!on)next.delete(r.id)
    else next.add(r.id)
  }
  return next
}
export function match(rows,query,view,selected){
  const s=query.trim().toLowerCase()
  return rows.filter(r=>(!s||[r.kind,r.workspace,r.title].join(' ').toLowerCase().includes(s))
    &&(view==='all'||(view==='private'?r.private:selected.has(r.id)&&!r.private)))
}
export function groups(rows){
  const sets=new Map()
  for(const row of rows){
    const key=JSON.stringify([row.kind,row.workspace])
    if(!sets.has(key))sets.set(key,{key,kind:row.kind,workspace:row.workspace,rows:[]})
    sets.get(key).rows.push(row)
  }
  return [...sets.values()]
}

// Keep the original order unless the reviewed profile would exceed its limit.
export function combine(parts){
  const freq=new Map()
  for(const part of parts){
    const lines=new Set(part.split('\n').map(s=>s.trim()).filter(Boolean))
    for(const line of lines)freq.set(line,(freq.get(line)||0)+1)
  }
  const lines=[...freq.keys()]
  if(lines.join('\n').length<=4000)return {text:lines.join('\n'),omitted:0}
  lines.sort((a,b)=>freq.get(b)-freq.get(a))
  let text='',omitted=0
  for(const line of lines){
    const next=text?text+'\n'+line:line
    if(next.length<=4000)text=next
    else omitted++
  }
  return {text,omitted}
}
