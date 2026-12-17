import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const hash = s => createHash('sha256').update(s).digest('hex')
export function check(ok, message='请求参数不正确', status=400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
export function str(value, limit, optional=false) {
  check(typeof value === 'string' && value.length <= limit && (optional || value.trim()), '内容为空或过长')
  return value.trim()
}
export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir,'chief.sqlite'))
  db.exec(`
    PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, digest TEXT UNIQUE,
      rules TEXT NOT NULL DEFAULT '[]', shareGroup INTEGER DEFAULT 0, revision INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, title TEXT NOT NULL, pair TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS members(room TEXT REFERENCES rooms, uid TEXT REFERENCES users, auto INTEGER DEFAULT 0,
      seen INTEGER DEFAULT 0, PRIMARY KEY(room,uid));
    CREATE INDEX IF NOT EXISTS roster ON members(uid);
    CREATE TABLE IF NOT EXISTS messages(seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT REFERENCES rooms,
      sender TEXT REFERENCES users, client TEXT, fingerprint TEXT, kind TEXT, body TEXT, target TEXT,
      reply INTEGER REFERENCES messages, at INTEGER, filename TEXT, mime TEXT, size INTEGER, UNIQUE(sender,client));
    CREATE INDEX IF NOT EXISTS timeline ON messages(room,seq);
    CREATE TABLE IF NOT EXISTS files(seq INTEGER PRIMARY KEY REFERENCES messages, bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS pending(seq INTEGER REFERENCES messages, uid TEXT REFERENCES users, due INTEGER,
      PRIMARY KEY(seq,uid));
    CREATE INDEX IF NOT EXISTS scheduled ON pending(due);
    CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, rev INTEGER NOT NULL);
  `)
  const one = (sql,...args) => db.prepare(sql).get(...args)
  const all = (sql,...args) => db.prepare(sql).all(...args)
  const run = (sql,...args) => db.prepare(sql).run(...args)
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE')
    try { const result=fn(); db.exec('COMMIT'); return result }
    catch(e) { db.exec('ROLLBACK'); throw e }
  }
  function notify(uid) {
    run('UPDATE users SET revision=revision+1 WHERE id=?',uid)
    run('INSERT INTO outbox(uid,rev) SELECT id,revision FROM users WHERE id=?',uid)
  }
  const people = room => all('SELECT uid FROM members WHERE room=? ORDER BY uid',room).map(m=>m.uid)
  const touch = room => people(room).forEach(notify)
  const account = id => one('SELECT id,name,revision,rules,shareGroup FROM users WHERE id=? AND digest IS NOT NULL',id)
  function provision(action,id,name) {
    check(/^[a-zA-Z0-9_.-]{1,48}$/.test(id||''),'工号须为 1–48 位字母、数字、点、横线或下划线')
    const token = randomBytes(32).toString('base64url')
    return atomic(()=>{
      if (action==='add') {
        check(!one('SELECT id FROM users WHERE id=?',id),'工号已存在')
        run('INSERT INTO users(id,name,digest) VALUES(?,?,?)',id,str(name,40),hash(token))
      } else {
        check(['rotate','disable'].includes(action) && one('SELECT id FROM users WHERE id=?',id),'员工不存在或操作错误')
        run('UPDATE users SET digest=? WHERE id=?',action==='disable'?null:hash(token),id)
        run('UPDATE members SET auto=0 WHERE uid=?',id)
        run('UPDATE pending SET due=NULL WHERE uid=?',id)
      }
      for (const u of all('SELECT id FROM users')) notify(u.id)
      return action==='disable'?null:token
    })
  }
  function member(uid,id) {
    const r=one('SELECT r.*,m.auto,m.seen FROM rooms r JOIN members m ON r.id=m.room WHERE r.id=? AND m.uid=?',id,uid)
    check(r,'无法访问该会话',403)
    return r
  }
  function room(uid,{members,title,group}) {
    check(Array.isArray(members) && members.length>0 && members.length<=49 && members.every(x=>typeof x==='string' && account(x)))
    const ids=[...new Set([...members,uid])].sort()
    check(ids.length===members.length+1 && (group===true?ids.length>=3:ids.length===2),'请选择有效成员')
    const pair=group===true?null:JSON.stringify(ids)
    const old=pair && one('SELECT id FROM rooms WHERE pair=?',pair)
    if(old) return old
    const id=randomUUID()
    run('INSERT INTO rooms VALUES(?,?,?)',id,pair?'':str(title,50),pair)
    for(const x of ids) run('INSERT INTO members(room,uid) VALUES(?,?)',id,x)
    touch(id)
    return {id}
  }
  function snapshot(uid) {
    const a=account(uid)
    const contacts=all('SELECT id,name,digest IS NOT NULL AS active FROM users ORDER BY name')
    const rooms=all(`SELECT r.id,r.title,r.pair IS NULL AS grouped,m.auto,
      (SELECT count(*) FROM messages WHERE room=r.id AND seq>m.seen AND sender<>m.uid) unread,
      (SELECT max(seq) FROM messages WHERE room=r.id) last
      FROM rooms r JOIN members m ON r.id=m.room WHERE m.uid=? ORDER BY last DESC`,uid)
    for (const r of rooms) {
      r.members=people(r.id)
      r.preview=one('SELECT substr(body,1,60) body,filename,at,kind FROM messages WHERE seq=?',r.last)
    }
    return {me:a.id,name:a.name,rev:a.revision,rules:JSON.parse(a.rules),shareGroup:!!a.shareGroup,contacts,rooms}
  }
  function configure(uid,p) {
    check(Array.isArray(p.rules) && p.rules.length<=40 && typeof p.shareGroup==='boolean')
    const rules=p.rules.map(r=>({q:str(r.q,200),a:str(r.a,1200)}))
    check(new Set(rules.map(r=>r.q)).size===rules.length,'不能有重复问题')
    run('UPDATE users SET rules=?,shareGroup=? WHERE id=?',JSON.stringify(rules),+p.shareGroup,uid)
    run('UPDATE members SET auto=0 WHERE uid=?',uid)
    run('UPDATE pending SET due=NULL WHERE uid=?',uid)
    notify(uid)
  }
  // External text is data only. No agent, model, tool, file or command capability.
  function approved(uid,m) {
    const owner=account(uid)
    if(!owner || m.kind!=='human' || m.sender===uid || m.filename || m.target!==uid || !account(m.sender)) return
    if(!member(uid,m.room).pair && !owner.shareGroup) return
    return JSON.parse(owner.rules).find(r=>r.q===m.body)?.a
  }
  function history(uid,id,before) {
    member(uid,id)
    const rows=all(`SELECT m.seq,m.room,m.sender,m.kind,m.body,m.at,m.target,m.reply,m.filename,m.mime,m.size,
       p.seq IS NOT NULL pending,p.due FROM messages m LEFT JOIN pending p ON m.seq=p.seq AND p.uid=?
       WHERE m.room=? AND m.seq<? ORDER BY m.seq DESC LIMIT 61`,uid,id,before)
    const more=rows.length>60
    if(more) rows.pop()
    for(const m of rows) if(m.pending) m.approved=approved(uid,m)
    return {items:rows.reverse(),more}
  }
  function send(uid,id,p,file) {
    const r=member(uid,id)
    const body=str(p.body??'',4000,true)
    check((body||file) && /^[a-f0-9-]{32,36}$/i.test(p.client||'') && typeof p.client==='string')
    check(!p.kind || p.kind==='human','发送身份由服务端确定',403)
    const peers=people(id).filter(x=>x!==uid)
    const target=r.pair?peers[0]:p.target||null
    check(!target || (peers.includes(target) && account(target)), '对方不在会话或已停用')
    const reply=p.reply??null
    const fingerprint=hash(JSON.stringify([id,body,target,reply,file?.name,file&&hash(file.bytes)]))
    const prev=one('SELECT seq,fingerprint FROM messages WHERE sender=? AND client=?',uid,p.client)
    if(prev) { check(prev.fingerprint===fingerprint,'重复请求内容不一致',409); return {seq:prev.seq} }
    if(reply!==null) {
      check(Number.isSafeInteger(reply) && one('SELECT seq FROM messages WHERE seq=? AND room=?',reply,id),'引用的消息不存在')
      run('DELETE FROM pending WHERE seq=? AND uid=?',reply,uid)
    }
    // A human response in a DM supersedes any queued automatic reply in that DM.
    // Leave other questions pending for the owner, but cancel their timers.
    if(r.pair) run('UPDATE pending SET due=NULL WHERE uid=? AND due IS NOT NULL AND seq IN (SELECT seq FROM messages WHERE room=?)',uid,id)
    const seq=run(`INSERT INTO messages(room,sender,client,fingerprint,kind,body,target,reply,at,filename,mime,size)
      VALUES(?,?,?,?,'human',?,?,?,?,?,?,?)`,id,uid,p.client,fingerprint,body,target,reply,Date.now(),file?.name??null,file?.mime??null,file?.bytes.length??null).lastInsertRowid
    if(file) run('INSERT INTO files VALUES(?,?)',seq,file.bytes)
    if(target) {
      const auto=member(target,id).auto && approved(target,one('SELECT * FROM messages WHERE seq=?',seq))
      run('INSERT INTO pending VALUES(?,?,?)',seq,target,auto?Date.now()+5000:null)
    }
    touch(id)
    return {seq}
  }
  function control(uid,id,p) {
    const r=member(uid,id)
    if(p.action==='auto') {
      check(typeof p.on==='boolean')
      if(p.on) {
        const a=account(uid)
        check((r.pair||a.shareGroup) && JSON.parse(a.rules).length,'请先设置公开问答，并按需允许群聊使用')
      }
      run('UPDATE members SET auto=? WHERE room=? AND uid=?',+p.on,id,uid)
      run('UPDATE pending SET due=NULL WHERE uid=? AND seq IN (SELECT seq FROM messages WHERE room=?)',uid,id)
    } else if(p.action==='read') {
      check(Number.isSafeInteger(p.seq) && one('SELECT seq FROM messages WHERE seq=? AND room=?',p.seq,id))
      if(r.seen>=p.seq) return
      run('UPDATE members SET seen=? WHERE uid=? AND room=?',p.seq,uid,id)
    } else {
      check(Number.isSafeInteger(p.seq) && ['answer','take','ignore'].includes(p.action))
      const m=one('SELECT m.* FROM messages m JOIN pending p USING(seq) WHERE p.uid=? AND m.seq=? AND m.room=?',uid,p.seq,id)
      check(m,'此消息已处理',409)
      if(p.action==='answer') {
        const answer=approved(uid,m)
        check(answer,'无匹配的授权答案，需本人处理',403)
        run("INSERT INTO messages(room,sender,kind,body,reply,at) VALUES(?,?,'chief',?,?,?)",id,uid,answer,p.seq,Date.now())
        touch(id)
      }
      if(p.action==='take') run('UPDATE pending SET due=NULL WHERE seq=? AND uid=?',p.seq,uid)
      else run('DELETE FROM pending WHERE seq=? AND uid=?',p.seq,uid)
    }
    notify(uid)
  }
  function due() {
    for(const job of all('SELECT p.seq,p.uid,m.room FROM pending p JOIN messages m USING(seq) WHERE due<=? LIMIT 64',Date.now())) {
      atomic(()=>{
        const m=one('SELECT m.* FROM messages m JOIN pending p USING(seq) WHERE p.uid=? AND m.seq=? AND p.due<=?',job.uid,job.seq,Date.now())
        if(!m) return
        const allowed=member(job.uid,m.room).auto && approved(job.uid,m)
        control(job.uid,m.room,{action:allowed?'answer':'take',seq:m.seq})
      })
    }
  }
  return {db,one,run,all,atomic,provision,account,member,snapshot,room,history,send,configure,control,due}
}
