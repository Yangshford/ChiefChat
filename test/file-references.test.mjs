import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fileReferences} from '../plugin/src/file-references.js'
import {sheetPreview} from '../plugin/src/sheet.js'

test('recognizes reports and previews without reading paths or treating shell examples as files', () => {
  const text = '周报：`/home/demo/文档/周报/20261214.xlsx`，预览图：/home/demo/图.png。\n`./工作区/第 1 次 (确认).md`\n`C:\\work\\设计.txt`'
  assert.deepEqual(fileReferences(text).map(f => f.name), ['20261214.xlsx', '图.png', '第 1 次 (确认).md', '设计.txt'])
  assert.deepEqual(fileReferences(text).map(f => text.slice(f.start, f.end))[1], '/home/demo/图.png')
  const skip = [
    '`workspace-write` `/home/demo/文档/周报` /goal ./dir/ `cat /tmp/work.md`',
    'https://example.org/a.md?url=/tmp/b.txt file:///tmp/c.md //host/file.xlsx `\\\\host\\folder\\d.md`',
    '```sh\ncat /tmp/secret.md\n```\n~~~md\n/a.md\n~~~\n    /code.md',
    '[网站](https://example.org/a.md) [`/a.md`](https://example.org) ![图](/tmp/a.png)',
    '[隐藏](javascript:alert(1)) [远程](//host/sheet.xlsx) [bad](%00/tmp/b.txt)',
  ]
  for (const example of skip) assert.deepEqual(fileReferences(example), [], example)
})

test('a Markdown file points to its decoded destination, never its misleading label',()=>{
  const refs=fileReferences('[伪装.md](</work/周%20报.xlsx>) [链接](https://example.org/x.xlsx)')
  assert.equal(refs.length,1)
  assert.equal(refs[0].name,'周 报.xlsx')
  assert.equal(refs[0].path,'/work/周 报.xlsx')
})
test('malformed archives fail before rendering',async()=>{
  for(const length of [0,24,1024,65540])await assert.rejects(sheetPreview(new Uint8Array(length)))
})

test('local image destinations are opt-in, decoded once, and never taken from examples or network URLs', () => {
  const text = [
    '周报 ![周报预览](</tmp/周报 (1).png> "预览") ![图](./%E5%9B%BE.jpg?v=1)',
    '![远程](https://example.org/img.jpg) ![网络](//server/p.png) ![目录](%2F%2Fhost/x.png)',
    '![脚本](javascript:a.png) ![无效](%xy.png) ![矢量](./demo.svg)',
    '\x60![代码](./example.png)\x60', '~~~', '![示例](/tmp/code.png)', '~~~',
  ].join('\n')
  assert.deepEqual(fileReferences(text), [])
  const images = fileReferences(text, { images: true })
  assert.deepEqual(images.map(f => [f.kind, f.alt, f.path]), [
    ['image', '周报预览', '/tmp/周报 (1).png'], ['image', '图', './图.jpg'],
  ])
  assert.equal(text.slice(images[0].start, images[0].end), '![周报预览](</tmp/周报 (1).png> "预览")')
})
