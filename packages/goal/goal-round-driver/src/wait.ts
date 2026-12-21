/** Host-only dependency projection. Session replay never grants automatic authority. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GoalView, GoalWaitCondition } from '@deepseek-ai/dsh-goal'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-tools'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

const key = z.string().trim().min(1)
const conditionSchema: z.ZodType<GoalWaitCondition> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }),
  z.object({ kind: z.literal('tool'), name: key }),
  z.object({ kind: z.literal('jobs'), mode: z.enum(['any', 'all']), ids: z.array(key).min(1) }),
])
const waitSchema = z.object({
  waitId: key, sessionId: key, goalId: key, revision: z.number().int().positive(),
  condition: conditionSchema,
})
/** One exact wait registration, owned by one session and goal revision. */
interface Wait {
  waitId: string
  sessionId: string
  goalId: string
  revision: number
  condition: GoalWaitCondition
}
const stateSchema = z.object({
  wait: waitSchema.nullable(),
  settled: z.record(z.string(), z.enum(['completed', 'failed', 'killed'])),
})
type State = z.infer<typeof stateSchema>

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Explicit dependency registered when no independent goal work remains. */
    'goal/wait': Wait
    /** Consumed wait and the terminal outcomes or tool recovery that satisfied it. */
    'goal/wake': Wait & { reason: string }
  }
}

function jobKey(owner: string, id: string): string {
  return JSON.stringify([owner, id])
}

export const waitProjection = {
  key: 'goalWait',
  stateVersion: 1,
  stateSchema,
  init: (): State => ({ wait: null, settled: {} }),
  apply(state: State, event: SessionEvent): State {
    switch (event.type) {
      case 'job/settled': {
        const { owner, jobId, status } = event.data
        const id = jobKey(owner, jobId)
        return state.settled[id] ? state : { ...state, settled: { ...state.settled, [id]: status } }
      }
      case 'goal/wait':
        return { ...state, wait: waitSchema.parse(event.data) }
      case 'goal/wake':
        return state.wait?.waitId === event.data.waitId ? { ...state, wait: null } : state
      case 'user/message':
        // The committed human input itself is the durable consumption record.
        if (event.data.source.kind === 'user' && state.wait) return { ...state, wait: null }
        break
      case 'goal/change':
        if (!state.wait) break
        if (event.data.operation === 'resume' && event.data.goal.id === state.wait.goalId
          && event.data.goal.revision === state.wait.revision + 1) {
          return { ...state, wait: { ...state.wait, revision: event.data.goal.revision } }
        }
        return { ...state, wait: null }
    }
    return state
  },
} satisfies ProjectionDefinition<'goalWait', State>

/** Reconcile durable settlements first, including jobs no longer in the live registry. */
export function checkWait(ctx: Context, agent: Agent, state: State, condition: GoalWaitCondition): { ready: boolean; reason: string } | undefined {
  if (condition.kind === 'user') return
  if (condition.kind === 'tool') return ctx.get('tools')?.get(condition.name, agent) ? { ready: true, reason: 'tool restored' } : undefined
  const jobs = ctx.get('jobs')?.list(agent.id) ?? []
  const missing: string[] = []
  const results: string[] = []
  for (const id of condition.ids) {
    const status = state.settled[jobKey(agent.id, id)]
      ?? jobs.find(job => job.id === id && job.owner === agent.id)?.status
    if (!status) missing.push(id)
    else if (status !== 'running' && status !== 'stopping') results.push(id + '=' + status)
  }
  if (results.length === condition.ids.length || (condition.mode === 'any' && results.length)) return { ready: true, reason: results.join(', ') }
  if (missing.length) return { ready: false, reason: 'Missing job record: ' + missing.join(', ') }
}

export function registration(agent: Agent, goal: GoalView, condition: GoalWaitCondition): Wait {
  return waitSchema.parse({ waitId: randomUUID(), sessionId: agent.id, goalId: goal.id, revision: goal.revision, condition })
}
