import assert from 'node:assert/strict'
import {test} from 'node:test'
import {runInNewContext} from 'node:vm'
import {compose} from '../standalone/compose.mjs'

const entry = (id, needs) => `window.__ModuleLoader__.load({
  id: '${id}',
  factory(require) {
    const ui = require('react')
    return {inject: ${JSON.stringify(needs)}, TeamDashboard: ui, apply(ctx, options) { ctx.mount('${id}', ui, options) }}
  }
})`
const bot = entry('@yangyuchen/ds-bot-native', ['slots','sessions','uiSession'])
const chat = entry('@yangyuchen/chiefchat', ['slots','connection','sessions'])

test('one client registers both features once on the same DSH context', async () => {
  const registrations = []
  const loader = Object.freeze({load: module => registrations.push(module)})
  const window = Object.freeze({__ModuleLoader__:loader})
  runInNewContext(compose(bot,chat,'@yangyuchen/chiefchat'),{window})
  assert.equal(registrations.length,1)
  assert.equal(registrations[0].id,'@yangyuchen/chiefchat')
  const react = {}
  const client = registrations[0].factory(name => {
    assert.equal(name,'react')
    return react
  })
  assert.deepEqual([...client.inject],['slots','sessions','uiSession','connection'])
  const mounts = []
  await client.apply({mount(name,ui,options) {
    assert.equal(ui,react)
    if (name.endsWith('/ds-bot-native')) {
      assert.equal(options.dashboard.title,'ChiefChat')
      assert.equal(options.dashboard.extra,react)
    } else assert.equal(options,undefined)
    mounts.push(name)
  }})
  assert.deepEqual(mounts,['@yangyuchen/ds-bot-native','@yangyuchen/chiefchat'])
})

test('rejects missing, duplicate and misidentified client registrations', () => {
  assert.throws(()=>compose('',chat,'@yangyuchen/chiefchat'),/Unexpected client entry/)
  assert.throws(()=>compose(bot,chat+chat,'@yangyuchen/chiefchat'),/Unexpected client entry/)
  assert.throws(()=>runInNewContext(compose(chat,bot,'@yangyuchen/chiefchat')),/Unexpected client identity/)
})

test('source installs contain the local engine, search, fetch and a single combined client', async () => {
  const {readFileSync,existsSync} = await import('node:fs')
  const path = name => new URL('../plugin/'+name,import.meta.url)
  const read = name => readFileSync(path(name),'utf8')
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(readFileSync(new URL('../standalone/native.json',import.meta.url)))
  const native = JSON.parse(read('native/package.json'))
  assert.equal(pkg.version,lock.version)
  assert.equal(pkg.chiefchat.nativeVersion,native.version)
  assert.equal(native.version,lock.nativeVersion)
  assert.deepEqual(pkg.dependencies,native.dependencies)
  assert.ok(!Object.hasOwn(pkg.dependencies,native.name))
  const patch = read(pkg.dsh.bundle.patch)
  assert.ok(!patch.includes(native.name))
  for (const entry of ['.','./bot','./web-search','./web-fetch']) {
    assert.ok(existsSync(path(pkg.exports[entry])))
    assert.ok(patch.includes(pkg.name+entry.slice(1)))
  }
  const registrations=[]
  runInNewContext(read(pkg.exports['./client']),{TextDecoder,TextEncoder,window:{__ModuleLoader__:{load:entry=>registrations.push(entry)}}})
  assert.deepEqual(registrations.map(entry=>entry.id),[pkg.name])
  assert.match(read('./client.js'),/bt-board-launch/)
  assert.match(read('./client.js'),/cc-login/)
})
