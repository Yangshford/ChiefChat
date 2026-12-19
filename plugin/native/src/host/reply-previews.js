// Keep temporary report previews available to the local DSH window. Never
// accept a caller-supplied filesystem path without matching an assistant event.
import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { extractLocalMarkdownImages } from './im/outbound-images.js'
import { cleanLocalTarget } from './local-targets.js'
import { drainFileHandle, openFileWithinRoot, readFileWithinRoot } from './safe-file.js'

const MAX = 16 * 1024 * 1024
const LIMIT = 64 * 1024 * 1024
const FILE = /^[a-f0-9]{64}\.img$/
const jobs = new Map()
const directory = rt => join(rt.home, 'reply-previews')
const cachePath = (rt, id, seq, path) => join(directory(rt),
  createHash('sha256').update(JSON.stringify([id, seq, path])).digest('hex') + '.img')

function temporary(path) {
  return process.platform === 'linux' && path.startsWith('/tmp/') && resolve(path) === path
    && !path.includes('\\') && !path.includes('\0') && /\.(png|jpe?g|webp|gif)$/i.test(path)
}

function images(text) {
  const paths = new Set()
  if (!text.includes('![') || !text.includes('/tmp/')) return paths
  for (const link of extractLocalMarkdownImages(text)) {
    try {
      const path = cleanLocalTarget(link.path)
      if (temporary(path)) paths.add(path)
    } catch { /* not a local image */ }
    if (paths.size >= 8) break
  }
  return paths
}

function raster(bytes) {
  return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    || bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
    || ['GIF89a', 'GIF87a'].includes(bytes.toString('ascii', 0, 6))
    || (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
}

async function trim(dir) {
  const entries = []
  for (const name of await readdir(dir)) {
    if (!FILE.test(name)) continue
    const path = join(dir, name)
    const info = await lstat(path).catch(() => undefined)
    if (info?.isFile()) entries.push({ path, size: info.size, time: info.mtimeMs })
  }
  let total = 0
  for (const [i, entry] of entries.sort((a, b) => b.time - a.time).entries()) {
    total += entry.size
    if (total > LIMIT || i >= 128) await unlink(entry.path).catch(() => {})
  }
}

async function capture(rt, id, seq, path) {
  const key = cachePath(rt, id, seq, path)
  if (jobs.has(key)) return jobs.get(key)
  const pending = (async () => {
    if (await rt.inData?.(path) || await rt.privateOwnerOf?.(path, { base: '/tmp' })) return
    const { handle, stat } = await openFileWithinRoot('/tmp', path)
    let bytes
    try {
      if (stat.uid !== process.getuid() || stat.nlink !== 1 || !stat.isFile()) return
      bytes = await drainFileHandle(handle, stat, MAX)
    } finally { await handle.close() }
    if (!raster(bytes)) return
    if (rt.readOnly?.() === undefined) {
      const dir = directory(rt)
      await mkdir(dir, { mode: 0o700, recursive: true })
      const owner = await lstat(dir)
      if (owner.isDirectory() && owner.uid === process.getuid() && !(owner.mode & 0o077)) {
        await writeFile(key, bytes, { flag: 'wx', mode: 0o600 }).then(() => trim(dir)).catch(() => {})
      }
    }
    return bytes
  })().finally(() => jobs.delete(key))
  jobs.set(key, pending)
  return pending
}

export async function rememberPreviews(rt, id, seq, text) {
  if (!rt.home || !Number.isSafeInteger(seq) || rt.readOnly?.() !== undefined) return
  for (const path of images(text)) await capture(rt, id, seq, path).catch(() => {})
}

export async function replyPreview(rt, id, seq, path) {
  if (!rt.home || !Number.isSafeInteger(seq) || seq < 0 || !temporary(path)) return
  const key = cachePath(rt, id, seq, path)
  if (jobs.has(key)) return jobs.get(key)
  const cached = await readFileWithinRoot(directory(rt), key, MAX).catch(() => undefined)
  if (cached && raster(cached)) return cached
  // Older replies predate the cache. Only trust the exact stored message,
  // never Markdown supplied by the browser or text pasted by a user.
  const page = await rt.ctx.sessionController.page({
    address: { kind: 'session', sessionId: id }, throughSeq: seq, maxMessages: 2,
  }, AbortSignal.timeout(5000))
  const event = page.records.find(row => row.event.seq === seq)?.event
  if (event?.type !== 'assistant/message') return
  for (const block of event.data?.message?.content ?? []) {
    if (block?.type === 'text' && typeof block.text === 'string' && images(block.text).has(path)) {
      return capture(rt, id, seq, path)
    }
  }
}
