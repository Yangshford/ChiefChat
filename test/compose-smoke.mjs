// Ephemeral accounts for the isolated Compose CI stack only.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
const provision=(id)=>execFileSync('docker',['compose','exec','-T','api','node','server/admin.mjs','add',id,'Test'+id],{encoding:'utf8'}).trim().split('\n').at(-1)
const keys=[provision('0101'),provision('0102'),provision('0103')]
async function call(i,path,body,status=200) {
  const form=body instanceof FormData
  const r=await fetch('https://localhost/v1/'+path,{headers:{Authorization:'Bearer '+keys[i],...body&&!form?{'Content-Type':'application/json'}:{}},
    method:body?'POST':'GET',body:form?body:JSON.stringify(body)})
  assert.equal(r.status,status)
  return r.headers.has('content-disposition')?r.text():r.json()
}
const {id}=await call(0,'rooms',{members:['0102']})
const rev=(await call(1,'sync')).rev
const wait=call(1,'sync?since='+rev)
await new Promise(resolve=>setTimeout(resolve,250))
const data=new FormData()
data.set('message',JSON.stringify({client:randomUUID(),body:'HTTPS'}))
data.set('file',new Blob(['hello']),'demo.txt')
const {seq}=await call(0,'rooms/'+id+'/messages',data)
assert.equal((await wait).rooms[0].unread,1)
assert.equal(await call(1,'files/'+seq),'hello')
await call(2,'files/'+seq,undefined,403)
console.log('HTTPS delivery, binary download and membership checks passed')
