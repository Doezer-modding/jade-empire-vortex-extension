// The engine's tables: text "2DA V2.0" (override folder), binary "2DA V2.b" (game archives)
// A table is { columns: [name], rows: [{ label, cells: Map(lower-case column -> value) }] }
const EMPTY = '****'

function parseText (text) {
  const lines = text.split(/\r\n|\r|\n/)
  // line 0 is the version, line 1 an optional default value
  const [header, ...body] = lines.slice(2).filter(line => line.trim() !== '')
  if (header === undefined) throw new Error('No column line in table')
  const tokens = line => (line.match(/"[^"]*"|[^\s"]+/g) || []).map(t => t.replace(/^"|"$/g, ''))
  const columns = tokens(header)
  const rows = body.map(line => {
    const [label, ...values] = tokens(line)
    return { label, cells: new Map(columns.map((c, i) => [c.toLowerCase(), values[i] || EMPTY])) }
  })
  return { columns, rows }
}

function parseBinary (buffer) {
  let at = 9
  const string = end => {
    const stop = buffer.indexOf(end, at, 'latin1')
    if (stop < 0) throw new Error('Truncated table')
    const value = buffer.toString('latin1', at, stop)
    at = stop + 1
    return value
  }
  // column names end with a tab each, the list with a zero byte
  const columns = string('\0').split('\t').slice(0, -1)
  const count = buffer.readUInt32LE(at)
  at += 4
  const labels = Array.from({ length: count }, () => string('\t'))
  const data = at + count * columns.length * 2 + 2
  const rows = labels.map(label => ({
    label,
    cells: new Map(columns.map(column => {
      const start = data + buffer.readUInt16LE(at)
      at += 2
      return [column.toLowerCase(), buffer.toString('latin1', start, buffer.indexOf(0, start)) || EMPTY]
    }))
  }))
  return { columns, rows }
}

const parse = buffer => buffer.toString('latin1', 0, 8) === '2DA V2.b'
  ? parseBinary(buffer)
  : parseText(buffer.toString('latin1'))

function write (table) {
  const quote = v => /\s/.test(v) ? `"${v}"` : v
  const grid = [['', ...table.columns],
    ...table.rows.map(r => [r.label, ...table.columns.map(c => quote(r.cells.get(c.toLowerCase()) || EMPTY))])]
  const widths = grid[0].map((_, i) => Math.max(...grid.map(row => row[i].length)))
  return '2DA V2.0\r\n\r\n' +
    grid.map(row => row.map((v, i) => v.padEnd(widths[i])).join(' ').trimEnd()).join('\r\n') + '\r\n'
}

const same = (a, b) => a === b || (a !== undefined && b !== undefined && a.trim() !== '' && Number(a) === Number(b))

// Rows by label; repeated labels are told apart by their position among the repeats
function byLabel (table) {
  const seen = new Map()
  return new Map(table.rows.map(row => {
    const n = (seen.get(row.label) || 0) + 1
    seen.set(row.label, n)
    return [n === 1 ? row.label : `${row.label}#${n}`, row]
  }))
}

// What the mod sets differently from the game: "row column" -> { label, column, value }.
// Rows a mod leaves out are kept: most such mods were simply made from an older table.
function diff (original, mod) {
  const rows = byLabel(original)
  const changes = new Map()
  for (const [id, row] of byLabel(mod)) {
    for (const column of mod.columns) {
      const value = row.cells.get(column.toLowerCase())
      if (same(rows.get(id)?.cells.get(column.toLowerCase()), value)) continue
      changes.set(`${id} ${column.toLowerCase()}`, { id, label: row.label, column, value })
    }
  }
  return changes
}

// Cells that mods set to different values. mods: [{ name, table }] in deployment order
function conflicts (original, mods) {
  const owners = new Map()
  for (const mod of mods) {
    for (const [key, change] of diff(original, mod.table)) {
      if (!owners.has(key)) owners.set(key, { change, list: [] })
      owners.get(key).list.push({ mod: mod.name, value: change.value })
    }
  }
  const rows = byLabel(original)
  return [...owners].filter(([, o]) => o.list.some(x => !same(x.value, o.list[0].value)))
    .map(([key, o]) => ({
      key,
      original: rows.get(o.change.id)?.cells.get(o.change.column.toLowerCase()),
      owners: o.list
    }))
}

// Adds the mod's changes to merged. choices: key -> value that wins whatever the mod order
function mergeInto (merged, original, mod, choices = {}) {
  const table = { columns: [...merged.columns], rows: merged.rows.map(r => ({ label: r.label, cells: new Map(r.cells) })) }
  const rows = byLabel(table)
  for (const [key, { id, label, column, value }] of diff(original, mod)) {
    if (!table.columns.some(c => c.toLowerCase() === column.toLowerCase())) table.columns.push(column)
    if (!rows.has(id)) {
      rows.set(id, { label, cells: new Map() })
      table.rows.push(rows.get(id))
    }
    rows.get(id).cells.set(column.toLowerCase(), choices[key] ?? value)
  }
  return table
}

module.exports = { parse, write, diff, conflicts, mergeInto }
