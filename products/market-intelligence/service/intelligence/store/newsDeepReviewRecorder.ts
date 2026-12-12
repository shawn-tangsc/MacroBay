import type { AnalysisRun, AnalysisSummary } from '../../../contracts/marketAnalysisContracts'
import type { NewsWorkLogJudgement } from '../../../contracts/newsWorkLogContent'
import { createNewsDeepReviewStore } from './newsDeepReviewStore'
import {
  transferNewsDeepReview,
  type NewsDeepReviewRunSummary
} from './newsDeepReviewTransfer'

/**
 * 新闻线 persist 之后的深评转出回调（Chief 2026-12-12）。
 *
 * 装配处只调一次本工厂，拿到一个 `recordNewsDeepReview` 交给分析编排器；它负责三件：
 * 1. store 打不开：整条路缺席**但不影响分析**——只记一行 warn，回调变成空操作；
 * 2. 判读记录里 `deepReview.transfer === true` 才转，否/缺席由 `transferNewsDeepReview` 判；
 * 3. 任何异常只记一行 diagnostic，**不许把一次成功的判读变成失败**（写点是记录的附加物）。
 */
export type NewsDeepReviewRecorderPayload = Readonly<{
  run: Pick<AnalysisRun, 'id'>
  summary: NewsDeepReviewRunSummary
  itemId: string
  title?: string
  sourceUrl?: string
  snapshot?: Readonly<{ asOf?: string; factsCount?: number; evidenceCount?: number }>
}>

export function createNewsDeepReviewRecorder(input: Readonly<{
  filePath: string
  timeZone: string
  judgementOf?: (itemId: string) => NewsWorkLogJudgement | undefined
  now?: () => string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>): (payload: NewsDeepReviewRecorderPayload) => void {
  // 缺省走 console 的 MI_* 形态（与写点其它诊断同一条路）；装配处可换平台日志口。
  const log = input.log ?? ((level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => {
    console.log(JSON.stringify({ level, message, ...fields }))
  })
  let store: ReturnType<typeof createNewsDeepReviewStore> | undefined
  try {
    store = createNewsDeepReviewStore(input.filePath)
  } catch (error) {
    log('warn', 'News deep review store unavailable', {
      marker: 'mi.news-deep-review', state: 'unavailable', reason: error instanceof Error ? error.message : String(error)
    })
  }
  return (payload) => {
    if (store === undefined) return
    try {
      const judgement = input.judgementOf === undefined ? undefined : (() => {
        try {
          return input.judgementOf!(payload.itemId)
        } catch {
          return undefined
        }
      })()
      const result = transferNewsDeepReview({
        store,
        run: {
          summary: payload.summary,
          itemId: payload.itemId,
          ...(payload.title === undefined ? {} : { title: payload.title }),
          ...(payload.sourceUrl === undefined ? {} : { sourceUrl: payload.sourceUrl }),
          ...(payload.snapshot === undefined ? {} : { snapshot: payload.snapshot }),
          ...(judgement === undefined ? {} : { judgement })
        },
        now: input.now?.() ?? new Date().toISOString(),
        timeZone: input.timeZone
      })
      if (result !== undefined) {
        log('info', 'News deep review transfer', {
          marker: 'mi.news-deep-review',
          runId: payload.run.id,
          state: result.state,
          reasonCode: result.reasonCode,
          transferredToday: result.transferredToday
        })
      }
    } catch (error) {
      // 转出失败不能拖垮判读：留一行诊断就够，下一次运行还会再判。
      log('warn', 'News deep review transfer failed', {
        marker: 'mi.news-deep-review',
        runId: payload.run.id,
        state: 'failed',
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
