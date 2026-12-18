import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {compose} from './compose.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const lock = json(join(repo, 'standalone/native.json'))
const chat = join(repo, 'plugin')
const team = json(join(chat, 'package.json'))
if (!process.argv[2]) throw Error('Supply the Linux .tgz from ' + lock.url)
const archive = resolve(process.argv[2])
assert.equal(hash(archive), lock.sha256, 'Unverified Native archive')
const scratch = mkdtempSync(join(tmpdir(), 'chiefchat-'))
const output = join(repo, 'dist', 'yangyuchen-chiefchat-' + lock.version + '.tgz')
try {
  const root = join(scratch, 'package')
  const native = join(root, 'native')
  mkdirSync(native, {recursive:true})
  execFileSync('tar', ['-xzf', archive, '--strip-components=1', '--no-same-owner', '-C', native])
  const bot = json(join(native, 'package.json'))
  assert.equal(bot.name, '@yangyuchen/ds-bot-native')
  assert.equal(bot.version, lock.nativeVersion)
  renameSync(join(native, 'node_modules'), join(root, 'node_modules'))
  // Preserve Native's package-relative paths and runtime version. Cordis loads
  // the two server entries separately, each with its own declared services.
  const manifest = {
    ...team, version:lock.version, description:'ChiefChat · 本地 Bot、群聊与团队通讯',
    dependencies:bot.dependencies, bundleDependencies:bot.bundleDependencies,
    peerDependencies:bot.peerDependencies, peerDependenciesMeta:bot.peerDependenciesMeta,
    exports:{...team.exports, './bot':'./native/plugin.js',
      './web-search':'./native/web-search.js','./web-fetch':'./native/web-fetch.js'},
    chiefchat:{nativeVersion:bot.version, teamVersion:team.version}
  }
  delete manifest.files
  const write = (name, body) => writeFileSync(join(root, name), body)
  write('package.json', JSON.stringify(manifest, null, 2) + '\n')
  for (const file of ['index.js','sources.js','studio.js']) copyFileSync(join(chat,file),join(root,file))
  copyFileSync(join(native,'LICENSE'),join(root,'LICENSE'))
  write('NOTICE', 'ChiefChat includes DS Bot Native ' + bot.version + ' under Apache-2.0.\n' +
    'Source: ' + lock.url + '\nChiefChat combines the client registrations and Cordis entries.\n\n' + read(join(native,'NOTICE')))
  write('README.md',read(join(repo,'docs/standalone.md')))
  const patch = read(join(native, 'cordis.patch.yml'))
  assert.equal(patch.split('- insert:').length, 2)
  const entries = patch.replaceAll("'" + bot.name + "'", "'" + team.name + "/bot'")
    .replaceAll(bot.name + '/', team.name + '/')
    .replace('- insert:', '- insert:\n    - id: chiefchat\n      name: ' + JSON.stringify(team.name))
  assert.ok(!entries.includes(bot.name) && entries.includes(team.name + '/bot'))
  write('cordis.patch.yml', entries)
  write('client.js', compose(read(join(native,'client.js')), read(join(chat,'client.js')), team.name))
  mkdirSync(join(repo, 'dist'), {recursive:true})
  const file = join(scratch,'plugin.tgz')
  execFileSync('tar', ['--sort=name','--owner=0','--group=0','--numeric-owner','--mtime=@0','--mode=u+rwX,go+rX,go-w','-czf',file,'-C',scratch,'package'])
  copyFileSync(file,output)
  console.log(hash(output),output)
} finally {
  rmSync(scratch, {recursive:true,force:true})
}
