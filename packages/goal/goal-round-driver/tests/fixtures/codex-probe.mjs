import { channel } from 'node:diagnostics_channel'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function apply(ctx) {
  let run
  let step = 'mount'
  async function test() {
    const base = join(process.env.DSH_HOME, '..')
    const handle = await ctx.agents.create({
      sessionId: process.env.M2_SESSION,
      agentOptions: { provider: 'codex-app-server', model: 'gpt-5.4' },
      setup: async owner => { await ctx.agentPresets.mount(owner, 'bash-ucrt64') },
      meta: { cwd: join(base, 'workspace'), agentPreset: 'bash-ucrt64' },
    })
    const { agent } = handle
    const turns = []
    const diagnostics = channel('codex-plugin-dsh.tool-turn')
    const record = ({ calls, failures, resumed, threadId }) => turns.push({ calls, failures, resumed, threadId })
    diagnostics.subscribe(record)
    const job = Promise.withResolvers()
    try {
      step = 'job'
      ctx.permissionPresets.set(agent.session, 'read-only')
      const id = ctx.jobs.start({ owner: agent.id, kind: 'bash', label: 'controlled wait',
        run: () => ({ done: job.promise, cancel() { job.resolve({ status: 'killed' }) } }) })
      step = 'goal'
      const goal = ctx.goals.create(agent, { objective: 'wait for job then verify', maxGoalRounds: 2 })
      writeFileSync(join(base, 'wait.json'), JSON.stringify({
        action: 'wait', goal_id: goal.id, revision: goal.revision, wait_for: 'all', dependencies: id,
      }), { flag: 'wx' })
      const events = type => agent.session.snapshotEvents().filter(e => e.type === type)
      for (let i = 0; i < 240 && !events('turn/end').length; i++) await delay(50)
      await delay(400)
      const waiting = { rounds: ctx.goals.get(agent).roundsStarted, waits: events('goal/wait').length,
        receipts: events('tool/result').length, errors: events('tool/result').filter(e => e.data.message.isError).length,
        steps: events('step/start').length }
      step = 'wake'
      job.resolve({ status: 'completed' })
      for (let i = 0; i < 240 && events('turn/end').length < 2; i++) await delay(50)
      await agent.whenIdle()
      const outcomes = events('turn/end').map(e => e.data.reason)
      return { waiting, settlements: events('job/settled').length, wakes: events('goal/wake').length, rounds: ctx.goals.get(agent).roundsStarted,
        outcomes: outcomes.map(r => r.kind), orphan: outcomes.some(r => /receipt pending verification/.test(r.error?.message)),
        sameThread: Boolean(turns[0]?.threadId && turns[0].threadId === turns[1]?.threadId),
        turns: turns.map(({ calls, failures, resumed }) => ({ calls, failures, resumed })) }
    } finally {
      diagnostics.unsubscribe(record)
      job.resolve({ status: 'killed' })
      await handle.dispose()
    }
  }
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/m2', async handler(req, res) {
    if (req.method !== 'POST') return res.writeHead(405).end()
    run ??= test().catch(error => ({ step, error: error.name, code: error.code }))
    res.end(JSON.stringify(await run))
  } }))
}
