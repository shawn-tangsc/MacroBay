import type { PostCandidatePickResult } from '@platform/ai/agent/frameworks/dsh/registerDshIpc'

import { currentCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'

/**
 * 「生成帖子」按钮的候选挑选请求（2026-12-24 §9.8 / §9.9 方案②；用户手动触发生成）。
 *
 * 判定顺序：端口未接 → not-wired；读两池可作主内容的可挑数（抛错 → unreadable）；两池合计 0 → empty
 * （不签 pass、不入队、不叫醒）；已有上一次用户点击的未用未过期 pass（trigger=user-button）→ busy；
 * 否则入队 `{trigger:'user-button'}` → handed，抛错 → failed。请求本身不签发 pass、不调 wake。
 */
export type CandidatePickRequestDeps = Readonly<{
  port?: CandidateJobPort
}>

export function createCandidatePickRequest(
  deps: CandidatePickRequestDeps = {}
): () => Promise<PostCandidatePickResult> {
  return async () => {
    const port = deps.port ?? currentCandidateJobPort()
    if (port === undefined) {
      return Object.freeze({ ok: false, code: 'not-wired', detail: 'candidate job port not wired' })
    }
    let mainCounts: Readonly<{ material: number; view: number }>
    try {
      mainCounts = port.pickableMainCounts()
    } catch (error) {
      return Object.freeze({
        ok: false, code: 'unreadable',
        detail: error instanceof Error ? error.message : String(error)
      })
    }
    if (mainCounts.material + mainCounts.view === 0) {
      return Object.freeze({ ok: false, code: 'empty' })
    }
    let active: Readonly<{ trigger: string }> | undefined
    try {
      active = port.activePickPass()
    } catch (error) {
      return Object.freeze({
        ok: false, code: 'failed',
        detail: error instanceof Error ? error.message : String(error)
      })
    }
    if (active !== undefined && active.trigger === 'user-button') {
      return Object.freeze({ ok: false, code: 'busy' })
    }
    try {
      await port.enqueuePick({ trigger: 'user-button' })
    } catch (error) {
      return Object.freeze({
        ok: false, code: 'failed',
        detail: error instanceof Error ? error.message : String(error)
      })
    }
    return Object.freeze({ ok: true, code: 'handed' })
  }
}
