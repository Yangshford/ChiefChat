// Recognize file references in prose without interpreting commands, network
// locations or fenced examples. Keep offsets so the original message stays intact.
const FILE = /\.(?:xlsx?|xlsm|ods|csv|tsv|docx?|pptx?|pdf|mdx?|markdown|txt|rtf|log|jsonl?|ya?ml|toml|xml|html?|css|js|mjs|ts|tsx|jsx|py|go|java|rs|sql|sh|zip|tar|gz|png|jpe?g|gif|webp|svg|bmp|mp[34]|wav|mov)$/i
const PREFIX = /^(?:\/(?!\/)|[a-z]:[\\/]|\.{1,2}[\\/])/i
const BOUNDARY = /[\s:：,，。；;、（(【"'\u201c\u2018]/
const END = /[\s<>"'~|，。；：！？、）】\u201c\u201d\u2018\u2019\x60[\]]/
const SUFFIX = /(?:#L[1-9]\d*(?:-L[1-9]\d*)?|:[1-9]\d*(?::\d+)?)$/

function target(raw, quoted) {
  const location = raw.match(SUFFIX)?.[0] ?? ''
  const path = raw.slice(0, raw.length - location.length).replace(/\\/g, '/')
  if (/[\ud800-\udfff]/u.test(path) || !path || path.length > 4096 || !FILE.test(path) || /^(?:\/\/|~\/)/.test(path)) return
  if (/[\p{Cc}<>|?*"\x60\u202a-\u202e\u2066-\u2069]/u.test(path) || path.replace(/^[a-z]:\//i, '').includes(':')) return
  if (!PREFIX.test(raw) && (!quoted || /^[-@$]/.test(path) || /\s/.test(path.split('/')[0]))) return
  const name = path.split('/').pop()
  if (!name || name.startsWith('.') && !name.slice(1).includes('.')) return
  return { path, name, location }
}

export function fileReferences(text, { images = false } = {}) {
  const files = []
  if (!text || !text.includes('.')) return files
  let fence = null
  let offset = 0
  for (const line of text.split('\n')) {
    const base = offset
    offset += line.length + 1
    const marker = /^(?:\s*>)*\s*(\x60{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (marker) { fence = marker; continue }
    if (/^(?: {4}|\t|\s*\[[^\]]+\]:)/.test(line)) continue
    const add = (i, end, file, kind) => {
      if (file) files.push({ ...file, start: base + i, end: base + end, kind })
    }
    let i = 0
    while (i < line.length) {
      const ch = line[i]
      if (ch === '[') {
        const close = line.indexOf(']', i + 1)
        if (close === -1) break
        if (line[close + 1] === '(') {
          let depth = 1
          let end = close + 2
          while (end < line.length && depth) {
            if (line[end] === '(') depth++
            if (line[end] === ')') depth--
            end++
          }
          if (!depth && images && line[i - 1] === '!' && line[i - 2] !== '\\') {
            const dest = line.slice(close + 2, end - 1).trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, '').replace(/^<(.+)>$/, '$1')
            try {
              const file = target(decodeURIComponent(dest.replace(/[?#].*$/, '')), true)
              if (file && /\.(png|jpe?g|gif|webp)$/i.test(file.name)) {
                add(i - 1, end, { ...file, alt: line.slice(i + 1, close) }, 'image')
              }
            } catch { /* malformed escape */ }
          } else if (!depth && line[i - 1] !== '!') {
            const dest = line.slice(close + 2, end - 1).trim().replace(/^<(.+)>$/, '$1')
            try { add(i, end, target(decodeURIComponent(dest), true), 'markdown') } catch { /* malformed escape */ }
          }
          i = end
        } else i = close + 1
        continue
      }
      if (ch === '\x60') {
        let from = i + 1
        while (line[from] === ch) from++
        const ticks = line.slice(i, from)
        const close = line.indexOf(ticks, from)
        if (close === -1) break
        add(i, close + ticks.length, target(line.slice(from, close).trim(), true), 'code')
        i = close + ticks.length
        continue
      }
      if ((i === 0 || BOUNDARY.test(line[i - 1])) && PREFIX.test(line.slice(i, i + 4))) {
        let end = i
        while (end < line.length && !END.test(line[end])) end++
        let raw = line.slice(i, end).replace(/[.,;!]+$/, '')
        if (raw.endsWith(')') && !raw.includes('(')) raw = raw.slice(0, -1)
        add(i, i + raw.length, target(raw, false), 'plain')
        i = end
        continue
      }
      i++
    }
  }
  return files
}
