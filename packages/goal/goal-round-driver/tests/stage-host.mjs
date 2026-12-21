// Run from the seam root with Windows Node and a portable bundle as argv[2].
// Only for unsigned Host testing. The running desktop and input bundle stay untouched.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { build } from 'tsdown'

const asarDir = resolve('node_modules/.pnpm/@electron+asar@3.4.1/node_modules/@electron/asar/lib')
const { createRequire } = await import('node:module')
const require = createRequire(import.meta.url)
const asar = require(join(asarDir, 'asar.js'))
const { Pickle } = require(join(asarDir, 'pickle.js'))
const sha = data => createHash('sha256').update(data).digest('hex')
const source = resolve(process.argv[2], 'desktop/resources/app.asar')
const output = fs.mkdtempSync(resolve('node_modules/.m2-'))
const target = join(output, 'app.asar')
const packages = ['goal-round-driver', 'tool-goal', 'session', 'tool-jobs']
const packageDir = name => 'packages/' + (name === 'session' ? 'core' : name === 'tool-jobs' ? 'jobs' : 'goal') + '/' + name
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-b', ...packages.map(packageDir)])
const { header, headerSize } = asar.getRawHeader(source)
const original = fs.readFileSync(source)
const body = original.subarray(8 + headerSize)
const chunks = [body]
let offset = body.length
const replacements = new Map()
for (const name of packages) {
  const dir = packageDir(name)
  await build({
    config: false, entry: [dir + '/lib/types/index.js'], outDir: join(output, name),
    deps: { neverBundle: [/^@deepseek-ai\//, /^zod$/] },
    format: ['esm'], platform: 'node', target: 'es2024', fixedExtension: false,
    dts: false, clean: false, logLevel: 'error',
  })
  const code = fs.readFileSync(join(output, name, 'index.js'))
  assert(code.includes(name === 'tool-jobs' ? 'jobs/notice-claimed' : 'goal/wait'))
  const path = join('dsh/node_modules/@deepseek-ai/dsh-' + name, 'lib/index.js')
  replacements.set(path, code)
  const entry = path.split(sep).reduce((node, part) => node.files[part], header)
  assert(!entry.unpacked && !entry.link && entry.integrity.algorithm === 'SHA256')
  assert(code.length < entry.integrity.blockSize)
  console.log(name, { before: entry.integrity.hash, after: sha(code) })
  entry.integrity.hash = sha(code)
  entry.integrity.blocks = [sha(code)]
  entry.offset = String(offset)
  entry.size = code.length
  chunks.push(code)
  offset += code.length
}
// Preserve every unrelated offset, including native unpacked entries.
const index = Pickle.createEmpty()
index.writeString(JSON.stringify(header))
const size = Pickle.createEmpty()
size.writeUInt32(index.toBuffer().length)
fs.writeFileSync(target, Buffer.concat([size.toBuffer(), index.toBuffer(), ...chunks]), { flag: 'wx' })
fs.cpSync(source + '.unpacked', target + '.unpacked', { recursive: true })
for (const [path, code] of replacements) assert(asar.extractFile(target, path).equals(code))
console.log({ target, sourceSha256: sha(original), sha256: sha(fs.readFileSync(target)) })
