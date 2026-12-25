import { postGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import type { PostCandidatePickResult } from '@platform/ai/agent/frameworks/dsh/registerDshIpc'

import {
  currentPostCandidateSourceReadPort,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { startCandidateOrder } from './candidateOrderStart'
import { currentCandidateToolPort, type CandidateToolPort } from './candidateToolPorts'
import type { AutoPickCandidate } from '../store/candidateAutoPick'
import { releaseOrderStartLock, tryAcquireOrderStartLock } from './orderStartLock'
import { writeTriggerOf } from './writeTrigger'

/**
 * 「生成帖子」按钮（§9.13.3）：按已存 fresh 分数确定性选第一条可用候选并起单。
 * 不再入队 pick job、不签/不查 pickPass、不 wake AI；同进程单飞锁防连点并发。
 * 码集 handed（已按评分选定并起单）/busy/empty/unreadable/failed/not-wired。
 */
export type CandidatePickRequestDeps = Readonly<{
  port?: () => CandidateToolPort | undefined
  runner?: () => ReturnType<typeof postGenerationRunner>
  sourcePort?: () => PostCandidateSourceReadPort | undefined
  now?: () => number
}>

export type CandidatePickInput = Readonly<{ readerMessage?: string }>

function hotSlugOf(candidate: AutoPickCandidate): string | undefined {
  if (candidate.sourceRef === undefined || !candidate.sourceRef.startsWith('square-hot-topic:')) return undefined
  return candidate.sourceRef.slice('square-hot-topic:'.length)
}

export function createCandidatePickRequest(
  deps: CandidatePickRequestDeps = {}
): (input?: CandidatePickInput) => Promise<PostCandidatePickResult> {
  return async (input?: CandidatePickInput) => {
    if (!tryAcquireOrderStartLock()) return Object.freeze({ ok: false, code: 'busy' })
    try {
    const port = deps.port?.() ?? currentCandidateToolPort()
    if (port === undefined) {
      return Object.freeze({ ok: false, code: 'not-wired', detail: 'candidates-not-wired' })
    }
    const runner = deps.runner?.() ?? postGenerationRunner()
    if (runner === undefined) {
      return Object.freeze({ ok: false, code: 'not-wired', detail: 'runner-not-wired' })
    }
      let selection
      try {
        selection = port.autoPickSelection()
      } catch (error) {
        return Object.freeze({
          ok: false, code: 'unreadable',
          detail: error instanceof Error ? error.message : String(error)
        })
      }
      if (selection.baseCount === 0) return Object.freeze({ ok: false, code: 'empty' })
      if (selection.candidates.length === 0) return Object.freeze({ ok: false, code: 'scoring' })
      let candidates: readonly AutoPickCandidate[] = selection.candidates
      // §9.16 当前分：有热点候选才读一次榜（empty/scoring 先于热点读取，既有语义不变）；
      // 同一份榜喂给按分排序与热点资格过滤，不各读一套。
      let hotBoard: Awaited<ReturnType<NonNullable<PostCandidateSourceReadPort['readHotTopicBoard']>>> | undefined
      if (candidates.some((candidate) => hotSlugOf(candidate) !== undefined)) {
        const sourcePort = deps.sourcePort?.() ?? currentPostCandidateSourceReadPort()
        if (sourcePort !== undefined && typeof sourcePort.readHotTopicBoard === 'function') {
          try {
            const board = await sourcePort.readHotTopicBoard()
            if (
              board !== null && typeof board === 'object'
              && (board.state === 'available' || board.state === 'empty' || board.state === 'unavailable')
            ) hotBoard = board
          } catch {
            hotBoard = undefined
          }
        }
        if (hotBoard !== undefined) {
          try {
            selection = port.autoPickSelection({ hotBoard })
            candidates = selection.candidates
          } catch (error) {
            return Object.freeze({
              ok: false, code: 'unreadable',
              detail: error instanceof Error ? error.message : String(error)
            })
          }
        }
      }

      let eligible = candidates
      let hotUnreadable = false
      if (candidates.some((candidate) => hotSlugOf(candidate) !== undefined)) {
        if (hotBoard === undefined || hotBoard.state !== 'available' || hotBoard.stale === true) {
          hotUnreadable = true
          eligible = candidates.filter((candidate) => hotSlugOf(candidate) === undefined)
        } else {
          const onBoard = new Set(hotBoard.items.map((item) => item.slug))
          eligible = candidates.filter((candidate) => {
            const slug = hotSlugOf(candidate)
            return slug === undefined || onBoard.has(slug)
          })
        }
      }
      if (eligible.length === 0) {
        return Object.freeze({ ok: false, code: hotUnreadable ? 'unreadable' : 'empty' })
      }

      for (const candidate of eligible) {
        let detail
        try {
          detail = port.candidateDetail(candidate.id)
        } catch (error) {
          return Object.freeze({
            ok: false,
            code: 'unreadable',
            detail: error instanceof Error ? error.message : String(error)
          })
        }
        if (detail === null) continue
        const slug = hotSlugOf(candidate)
        // §2.39.2/PRD v62：按钮按分选材属自动选材，榜单可核时才把 onBoard 交给 writeTriggerOf 判 off-board。
        const onBoard = slug !== undefined && hotBoard !== undefined && hotBoard.state === 'available' && hotBoard.stale !== true
          ? hotBoard.items.some((item) => item.slug === slug)
          : undefined
        const trigger = writeTriggerOf(detail, {
          nowMs: (deps.now ?? Date.now)(),
          ...(onBoard === undefined ? {} : { onBoard })
        })
        // §9.36.3：defer/skip 不建群、不建单、不唤醒、不调模型；继续看下一名可用候选，全不行回既有空态。
        if (trigger.action !== 'start') continue
        let picked: ReturnType<CandidateToolPort['pickCandidateDirect']>
        try {
          picked = port.pickCandidateDirect({ candidateId: candidate.id, reason: 'user-button-score' })
        } catch (error) {
          return Object.freeze({
            ok: false, code: 'failed',
            detail: error instanceof Error ? error.message : String(error)
          })
        }
        if (!picked.ok) continue
        const started = await startCandidateOrder({
          trigger: 'score',
          port,
          candidates: [picked.candidate],
          rollback: () => { port.rollbackPick({ candidateIds: [picked.candidate.id] }) },
          runner,
          ...(input?.readerMessage === undefined ? {} : { readerMessage: input.readerMessage })
        })
        if (!started.ok) return Object.freeze({ ok: false, code: 'failed', detail: started.detail })
        return Object.freeze({ ok: true, code: 'handed' })
      }
      return Object.freeze({ ok: false, code: 'empty' })
    } finally {
      releaseOrderStartLock()
    }
  }
}
