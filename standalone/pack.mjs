// Ship the same directory DSH links in source installs. Keep local build tools,
// workspace files and settings out of the archive and bundle only production deps.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {accessSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const repo = fileURLToPath(new URL('../', import.meta.url))
const source = join(repo,'plugin')
const json = file => JSON.parse(readFileSync(file,'utf8'))
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const lock = json(join(repo, 'standalone/native.json'))
const manifest = json(join(source, 'package.json'))
assert.equal(manifest.version, lock.version)
assert.equal(manifest.chiefchat.nativeVersion, lock.nativeVersion)
const scratch = mkdtempSync(join(tmpdir(), 'chiefchat-'))
const output = join(repo, 'dist', 'yangyuchen-chiefchat-' + manifest.version + '.tgz')
try {
  const root = join(scratch, 'package')
  mkdirSync(root)
  for (const file of manifest.files) cpSync(join(source,file),join(root,file),{recursive:true})
  manifest.bundleDependencies = Object.keys(manifest.dependencies)
  writeFileSync(join(root,'package.json'),JSON.stringify(manifest,null,2)+'\n')
  if (process.argv[2]) {
    // Backward-compatible offline build. Import only dependencies from the pinned archive.
    const archive = resolve(process.argv[2])
    assert.equal(hash(archive), lock.sha256, 'Unverified Native archive')
    execFileSync('tar',['-xzf',archive,'--no-same-owner','-C',scratch,'package/node_modules'])
  } else {
    const stage = join(scratch,'deps')
    mkdirSync(stage)
    for (const file of ['.npmrc','package.json','package-lock.json']) cpSync(join(source,file),join(stage,file))
    execFileSync(process.execPath,[process.env.npm_execpath,'ci','--ignore-scripts','--omit=dev','--no-fund','--no-audit','--prefer-offline'],{cwd:stage,stdio:'inherit'})
    cpSync(join(stage,'node_modules'),join(root,'node_modules'),{recursive:true,verbatimSymlinks:true})
  }
  for (const dep of manifest.bundleDependencies) accessSync(join(root,'node_modules',dep,'package.json'))
  for (const entry of Object.values(manifest.exports)) accessSync(join(root,entry))
  mkdirSync(join(repo, 'dist'), {recursive:true})
  execFileSync('tar', ['--sort=name','--owner=0','--group=0','--numeric-owner','--mtime=@0','--mode=u+rwX,go+rX,go-w','-czf',output,'-C',scratch,'package'])
  console.log(hash(output),output)
} finally {
  rmSync(scratch, {recursive:true,force:true})
}
