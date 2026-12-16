// The Markdown assistants answer with, as React elements. No HTML is interpreted
// and links stay plain text: the answer comes from outside.
const React = require('react')

const h = React.createElement
const INLINE = /(`[^`]+`|\*\*[^*]+(?:\*(?!\*)[^*]*)*\*\*|\*[^*\s](?:[^*]*[^*\s])?\*)/

function inline (text) {
  return text.split(INLINE).map((part, i) => {
    if (!(i % 2)) return part
    if (part[0] === '`') return h('code', { key: i }, part.slice(1, -1))
    if (part.startsWith('**')) return h('strong', { key: i }, ...inline(part.slice(2, -2)))
    return h('em', { key: i }, ...inline(part.slice(1, -1)))
  })
}

const ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)$/

function markdown (text) {
  const blocks = []
  let paragraph = []
  let list = null
  let fence = null
  const add = (type, props, ...children) => blocks.push(h(type, { key: blocks.length, ...props }, ...children))
  const flush = () => {
    if (paragraph.length) add('p', null, ...paragraph.flatMap((line, i) => [i ? h('br', { key: 'br' + i }) : null, h('span', { key: i }, ...inline(line))]))
    if (list) add(list.type, list.start > 1 ? { start: list.start } : null, ...list.items.map((item, i) => h('li', { key: i }, ...inline(item))))
    paragraph = []
    list = null
  }
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      if (fence) { add('pre', null, fence.join('\n')); fence = null } else { flush(); fence = [] }
      continue
    }
    if (fence) { fence.push(line); continue }
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    const item = line.match(ITEM)
    if (heading) {
      flush()
      add('h4', null, ...inline(heading[1]))
    } else if (item) {
      const type = /\d/.test(item[1]) ? 'ol' : 'ul'
      if (paragraph.length || (list && list.type !== type)) flush()
      if (!list) list = { type, start: parseInt(item[1], 10) || 1, items: [] }
      list.items.push(item[2])
    } else if (!line.trim()) {
      flush()
    } else if (list && /^\s/.test(line)) {
      list.items[list.items.length - 1] += ' ' + line.trim()
    } else {
      if (list) flush()
      paragraph.push(line)
    }
  }
  if (fence) add('pre', null, fence.join('\n'))
  flush()
  return blocks
}

module.exports = markdown
