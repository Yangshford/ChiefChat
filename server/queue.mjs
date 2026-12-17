import amqp from 'amqplib'

// One gateway per SQLite volume. Only revision notices pass through RabbitMQ.
// Records stay in the outbox until the broker confirms a persistent publish.
export function relay(store, url, wake) {
  const queue='chiefchat.v1.updates'
  let connection, channel, busy=false, closed=false, retry=0
  async function tick() {
    if(busy || closed || Date.now()<retry) return
    busy=true
    try {
      if(url && !channel) {
        const conn=await amqp.connect(url,{timeout:5000})
        conn.on('error',()=>{})
        conn.on('close',()=>{ if(connection===conn){ connection=null; channel=null } })
        if(closed){ await conn.close();return }
        connection=conn
        const ch=await conn.createConfirmChannel()
        ch.on('error',()=>{})
        ch.on('close',()=>{ if(channel===ch){channel=null; conn.close().catch(()=>{})} })
        await ch.assertQueue(queue,{durable:true})
        await ch.prefetch(32)
        await ch.consume(queue,msg=>{
          if(!msg){conn.close().catch(()=>{});return}
          try { const event=JSON.parse(msg.content.toString()); wake(event.uid) }
          catch { /* Invalid notifications cannot create or alter messages. */ }
          ch.ack(msg)
        })
        channel=ch
      }
      for(const row of store.all('SELECT * FROM outbox ORDER BY id LIMIT 100')) {
        if(closed) break
        if(url) {
          const payload=Buffer.from(JSON.stringify({uid:row.uid,revision:row.rev}))
          await new Promise((resolve,reject)=>channel.sendToQueue(queue,payload,{persistent:true},e=>e?reject(e):resolve()))
        } else wake(row.uid)
        if(!closed) store.run('DELETE FROM outbox WHERE id=?',row.id)
      }
    } catch {
      retry=Date.now()+5000
      channel=null
      if(connection) await connection.close().catch(()=>{})
      if(!closed) console.warn('通知队列暂不可用，5 秒后重连。消息仍保存在数据库中。')
    } finally { busy=false }
  }
  const interval=setInterval(tick,1000)
  tick()
  return {tick, status:()=>!url?'local':channel?'ready':'retrying', async close(){
    closed=true; clearInterval(interval)
    if(connection) await connection.close().catch(()=>{})
  }}
}
