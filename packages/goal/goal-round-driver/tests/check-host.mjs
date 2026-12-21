// Windows Node: check-host.mjs <portable bundle> <isolated app.asar> <expected sha256>
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'

const root = fs.realpathSync(process.argv[2])
const archive = fs.realpathSync(process.argv[3])
assert.equal(createHash('sha256').update(fs.readFileSync(archive)).digest('hex'), process.argv[4])
const load = path => import(pathToFileURL(join(root, path)).href)
const { DesktopHostProcess } = await load('host.mjs')
const { stage } = await load('profile.mjs')
const base = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'dsh-m3-'))
for (const dir of ['workspace', 'codex', 'temp', 'home']) fs.mkdirSync(join(base, dir))
const home = join(base, 'home')
const profile = stage(base)
const patch = join(profile, "node_modules/dsh-b4-probe/bundle.yml")
fs.writeFileSync(patch, fs.readFileSync(patch, "utf8").replace("permissionPresets]", "permissionPresets, tools, goals, sessions]"))
fs.copyFileSync(new URL('./fixtures/host-probe.mjs', import.meta.url), join(profile, 'node_modules/dsh-b4-probe/index.js'))
const environment = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(SystemRoot|WINDIR|ComSpec|PATHEXT|OS|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS)$/i.test(key))),
  PATH: [root, join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';'),
  DSH_HOME: home, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
  CODEX_HOME: join(base, 'codex'), TEMP: join(base, 'temp'), TMP: join(base, 'temp'),
  M2_SESSION: 'session-' + randomUUID(), M2_RUNTIME: join(archive, 'dsh'),
}
for (const boot of [1, 2]) {
  const host = new DesktopHostProcess(join(root, 'desktop/DeepSeek Harness.exe'), environment.M2_RUNTIME, profile, {
    environment: { ...environment, M2_BOOT: String(boot) },
    primaryRuntime: join(root, 'desktop/resources/runtime/primary-runtime'),
    channels: [{ attach(child) {
      child.stdout.unpipe(process.stdout)
      child.stdout.resume()
      return () => false
    } }],
  })
  let timer
  try {
    const ready = await Promise.race([host.start().catch(() => { throw new Error('Host startup failed') }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Host timeout')), 90000) })])
    assert.equal(new URL(ready.url).hostname, '127.0.0.1')
    const response = await fetch(new URL('/m2', ready.url), { method: 'POST', redirect: 'error',
      headers: { cookie: ready.authenticationCookie }, signal: AbortSignal.timeout(30000) })
    assert.equal(response.status, 200)
    const facts = await response.json()
    console.log({ boot, ...facts })
    assert.deepEqual(facts, { tool: true, waits: 1, requests: boot - 1, rounds: boot - 1, wakes: boot - 1 })
  } finally {
    clearTimeout(timer)
    await host.stop(true)
  }
}
