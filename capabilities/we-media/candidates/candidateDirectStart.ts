import { postGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import type { PostCandidateDirectStartResult } from '@platform/ai/agent/frameworks/dsh/registerDshIpc'

import { startCandidateOrder } from './candidateOrderStart'
import { currentCandidateToolPort } from './candidateToolPorts'
import { writeTriggerOf } from './writeTrigger'

export type CandidateDirectStartDeps = Readonly<{ now?: () => number }>

/**
 * 候选卡右键「生成帖子」的直起单入口（§9.12）：不签/不查 pickPass、不入队 pick/gate、不 wake。
 * 先取 port/runner（缺 → not-wired，不动候选），再走 store CAS 底线，成功后与按钮挑选共用起单。
 */
export function createCandidateDirectStart(deps: CandidateDirectStartDeps = {}): (candidateId: string) => Promise<PostCandidateDirectStartResult> {
  return async (candidateId: string): Promise<PostCandidateDirectStartResult> => {
    const port = currentCandidateToolPort()
    if (port === undefined) return Object.freeze({ ok: false, code: 'not-wired', detail: 'candidates-not-wired' })
    const runner = postGenerationRunner()
    if (runner === undefined) return Object.freeze({ ok: false, code: 'not-wired', detail: 'runner-not-wired' })
    const trimmed = typeof candidateId === 'string' ? candidateId.trim() : ''
    if (trimmed === '') return Object.freeze({ ok: false, code: 'failed', detail: 'candidateId' })
    let detail
    try {
      detail = port.candidateDetail(trimmed)
    } catch {
      return Object.freeze({ ok: false, code: 'failed', detail: 'candidate-detail-unreadable' })
    }
    if (detail === null) return Object.freeze({ ok: false, code: 'gone' })
    // §9.36.3：起单前求值一次；defer/skip 不碰候选状态、不建群、不建单、不调模型。
    // §2.39.2/PRD v62：右键点名属用户显式选择，不传 onBoard、不判 off-board。
    const trigger = writeTriggerOf(detail, { nowMs: (deps.now ?? Date.now)() })
    if (trigger.action !== 'start') {
      if (trigger.reason === 'expired') return Object.freeze({ ok: false, code: 'expired' })
      const gone = trigger.reason === 'order-exists' || trigger.reason === 'used'
        || trigger.reason === 'rejected' || trigger.reason === 'discarded'
        || trigger.reason === 'not-gated' || trigger.reason === 'gate-failed' || trigger.reason === 'not-pooled'
      return Object.freeze({ ok: false, code: gone ? 'gone' : 'unusable' })
    }
    const picked = port.pickCandidateDirect({ candidateId: trimmed })
    if (!picked.ok) {
      if (picked.reason === 'not-found') return Object.freeze({ ok: false, code: 'gone' })
      return Object.freeze({ ok: false, code: picked.reason })
    }
    const started = await startCandidateOrder({
      trigger: 'user',
      port,
      candidates: [picked.candidate],
      rollback: () => { port.rollbackPick({ candidateIds: [picked.candidate.id] }) },
      runner
    })
    if (!started.ok) return Object.freeze({ ok: false, code: 'failed', detail: started.detail })
    return Object.freeze({ ok: true, code: 'started' as const })
  }
}
