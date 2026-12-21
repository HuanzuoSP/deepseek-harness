/** Diagnose from structured request and result facts, independently of response text. */
export interface CallFacts {
  calledTool?: boolean
  succeeded?: boolean
  failureCode?: string
}

export function diagnoseRound(facts: CallFacts, toolCount: number | undefined): string | undefined {
  if (facts.succeeded) return
  if (!facts.calledTool && facts.failureCode === undefined) {
    return toolCount === 0 ? 'empty catalog' : 'model made no call'
  }
  switch (facts.failureCode) {
    case 'APPROVAL_REJECTED':
    case 'FS_PERMISSION_DENIED':
      return 'authorization denied'
    default:
      return 'execution failed'
  }
}
