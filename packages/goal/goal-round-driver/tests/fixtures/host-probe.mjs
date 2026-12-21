import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

export async function apply(ctx) {
  const { LlmAdapter } = await import(pathToFileURL(join(process.env.M2_RUNTIME,
    'node_modules/@deepseek-ai/dsh-llm/lib/index.js')).href)
  let requests = 0
  class Mock extends LlmAdapter {
    async *stream() {
      requests++
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'verified' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['m2-local'], new Mock())
  let run
  let step = 'mount'
  async function test() {
    const options = {
      agentOptions: { provider: 'm2-local', model: 'mock' },
      setup: async owner => { await ctx.agentPresets.mount(owner, 'bash-ucrt64') },
    }
    const sessionId = process.env.M2_SESSION
    const resume = process.env.M2_BOOT === '2'
    const handle = resume
      ? await ctx.agents.resume({ ...options, resumeSessionId: sessionId })
      : await ctx.agents.create({ ...options, sessionId,
        meta: { cwd: join(process.env.DSH_HOME, '..', 'workspace'), agentPreset: 'bash-ucrt64' } })
    const { agent } = handle
    try {
      step = 'tool'
      const tool = JSON.stringify(ctx.tools.get('update_goal', agent)?.parameters ?? {}).includes('wait_for')
      step = 'wait'
      if (!resume) {
        const goal = ctx.goals.create(agent, { objective: 'verify wait', maxGoalRounds: 1 })
        ctx.bail('goal/wait', agent, goal, { kind: 'tool', name: 'm2_recovered' })
      } else {
        step = 'resume'
        const goal = ctx.goals.get(agent)
        if (goal.activation !== 'disarmed') throw new Error()
        ctx.goals.resume(agent, goal)
      }
      await delay(350)
      if (requests || ctx.goals.get(agent).roundsStarted) throw new Error()
      if (resume) {
        step = 'restore'
        ctx.tools.register({ name: 'm2_recovered', description: 'smoke', parameters: {},
          output: { schema: { type: 'string' }, render: () => [] }, execute: async () => 'ok' })
        for (let n = 0; n < 10; n++) ctx.emit('tools/change')
        for (let n = 0; n < 80 && ctx.goals.get(agent).phase === 'active'; n++) await delay(50)
      }
      step = 'evidence'
      await ctx.sessions.flush(agent.session)
      const events = agent.session.snapshotEvents()
      return { tool, requests, rounds: ctx.goals.get(agent).roundsStarted,
        waits: events.filter(e => e.type === 'goal/wait').length,
        wakes: events.filter(e => e.type === 'goal/wake').length }
    } finally { await handle.dispose() }
  }
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/m2', async handler(req, res) {
    if (req.method !== 'POST') return res.writeHead(405).end()
    run ??= test().catch(error => ({ step, error: error.name, code: error.code }))
    res.end(JSON.stringify(await run))
  } }))
}
