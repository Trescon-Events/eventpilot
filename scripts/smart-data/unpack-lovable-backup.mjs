// Extracts chosen public tables from a pg_dump custom archive (format 1.16, zstd) as COPY text files.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const [dump, outDir] = process.argv.slice(2)
const WANT = ['contact_records', 'company_records', 'apollo_phone_reveals', 'l1_categories', 'l2_categories',
  'extractions', 'lookup_usage', 'lookup_limits', 'contact_enrichment_costs', 'profiles', 'user_roles',
  'l2_classifications', 'research_cache']

const fd = fs.openSync(dump, 'r')
let pos = 0
const bytes = n => {
  const b = Buffer.alloc(n)
  if (fs.readSync(fd, b, 0, n, pos) !== n) throw new Error('unexpected end of file')
  pos += n
  return b
}
const byte = () => bytes(1)[0]
if (bytes(5).toString() !== 'PGDMP') throw new Error('not a pg_dump archive')
const version = [byte(), byte(), byte()]
const intSize = byte()
const offSize = byte()
const format = byte()
const compression = byte() // 0 none, 1 gzip, 2 lz4, 3 zstd
if (version[0] !== 1 || version[1] !== 16 || format !== 1 || compression !== 3) throw new Error(`unexpected header ${version} ${format} ${compression}`)
const int = () => {
  const sign = byte()
  let v = 0
  const b = bytes(intSize)
  for (let i = 0; i < intSize; i++) v += b[i] * 256 ** i
  return sign ? -v : v
}
const str = () => { const n = int(); return n < 0 ? null : bytes(n).toString('utf8') }

for (let i = 0; i < 7; i++) int() // creation time
str(); str(); str() // database, server version, pg_dump version

const entries = []
const count = int()
for (let i = 0; i < count; i++) {
  const id = int(); int(); str(); str()
  const tag = str(), desc = str()
  int(); str(); str()
  const copy = str(), schema = str()
  str(); str(); int(); str(); str() // tablespace, access method, relkind, owner, with oids
  while (str() !== null) { /* dependencies */ }
  const flag = byte()
  let offset = 0n
  const o = bytes(offSize)
  for (let b = 0; b < offSize; b++) offset += BigInt(o[b]) << BigInt(8 * b)
  entries.push({ id, tag, desc, schema, copy, offset: flag === 2 ? Number(offset) : null })
}

fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
const wanted = new Map(entries.filter(x => x.desc === 'TABLE DATA' && x.schema === 'public' && WANT.includes(x.tag)).map(x => [x.id, x]))
const size = fs.fstatSync(fd).size
const done = new Set()
while (pos < size) {
  const type = byte()
  if (type !== 1) throw new Error(`unexpected block type ${type}`)
  const e = wanted.get(int())
  const chunks = []
  for (let n = int(); n > 0; n = int()) { if (e) chunks.push(bytes(n)); else pos += n }
  if (!e) continue
  let data = zlib.zstdDecompressSync(Buffer.concat(chunks))
  const end = data.lastIndexOf('\\.\n')
  if (end >= 0 && (end === 0 || data[end - 1] === 10)) data = data.subarray(0, end)
  let rows = 0
  for (let i = data.indexOf(10); i >= 0; i = data.indexOf(10, i + 1)) rows++
  const columns = e.copy.slice(e.copy.indexOf('(') + 1, e.copy.lastIndexOf(')')).split(', ')
  fs.writeFileSync(path.join(outDir, `${e.tag}.copy`), data, { mode: 0o600 })
  fs.writeFileSync(path.join(outDir, `${e.tag}.columns.json`), JSON.stringify(columns), { mode: 0o600 })
  done.add(e.tag)
  console.log(e.tag, 'rows', rows, 'columns', columns.join(','))
}
for (const name of WANT) if (!done.has(name)) console.log(name, 'NOT FOUND')
