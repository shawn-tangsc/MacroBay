import type { AnalysisSummary } from '@capabilities/briefing/browser'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import type { NewsAnalysisDetailView, NewsAnalysisReadView } from '../contracts/newsAnalysisRead'
import type { NewsMaterials } from '../store/newsMaterialStore'
import {
  newsAnalysisCoreOf,
  type NewsAnalysisCore,
  type NewsAnalysisJudgementSource,
  type NewsAnalysisMagnitudeSource
} from '../store/newsAnalysisDetailProjection'
import {
  newsInterpretationRunLookup,
  type NewsInterpretationRunLookupRepository
} from './analysisNewsInterpretationRead'

export type { NewsAnalysisJudgementSource, NewsAnalysisMagnitudeSource } from '../store/newsAnalysisDetailProjection'

/**
 * 按新闻条目读「最近一次成功判读」的投影（R53 §9.4 WP3，解读线）。
 *
 * 只读依赖注入的 repository 与评分读口：
 * - 「最近成功 run」复用 `analysisNewsInterpretationRead` 的查找（不另写第二份判据）；
 * - 字段拼法复用 `newsAnalysisCoreOf` 纯投影（与殿详情同一实现）；
 * - 不建新表、不新增 IPC、不读界面句子、不重算事实；
 * - 无成功 run / 无摘要 → `none`；
 * - 有成功 run、读成功但投影没有任何可画块 → `empty`（与 `none` 分开）；
 * - 存储或依赖异常 → `failed`（不抛给界面吞成空）。
 */
export type NewsAnalysisReadDependencies = Readonly<{
  repository: NewsInterpretationRunLookupRepository & Readonly<{
    getSummaryForRun: (runId: string) => AnalysisSummary | undefined
  }>
  /** 与列表「已分析」同一把账本键：最新判定行有 storyKey 用 storyKey，否则 item:<itemId>。 */
  dedupeKeyOf?: (itemId: string) => string | undefined
  judgementOf?: (itemId: string) => NewsAnalysisJudgementSource | undefined
  magnitudeOf?: (itemId: string) => NewsAnalysisMagnitudeSource | undefined
  materialsOf?: (itemId: string) => NewsMaterials | undefined
  vocabulary: MarketAnalysisReadableNames
  language?: 'zh-CN' | 'en-US'
}>

/** 只留本屏两卡消费的字段；殿详情的 verdict/object/io/meta/scoringComposition 不搬进来。 */
function detailViewOf(core: NewsAnalysisCore): NewsAnalysisDetailView | undefined {
  const detail: NewsAnalysisDetailView = {
    ...(core.why === undefined ? {} : { why: core.why }),
    ...(core.audience === undefined ? {} : { audienceText: core.audience }),
    ...(core.economicImpactText === undefined ? {} : { economicImpactText: core.economicImpactText }),
    ...(core.extracted === undefined ? {} : { extracted: core.extracted }),
    ...(core.checks.length === 0 ? {} : { checks: core.checks }),
    ...(core.invalidationText === undefined ? {} : { invalidationText: core.invalidationText }),
    ...(core.deepReview === undefined ? {} : { deepReview: core.deepReview }),
    ...(core.whatText === undefined ? {} : { whatText: core.whatText }),
    ...(core.transmission === undefined ? {} : { transmission: core.transmission })
  }
  return Object.keys(detail).length === 0 ? undefined : detail
}

export async function readNewsAnalysisForItem(
  deps: NewsAnalysisReadDependencies,
  itemId: string
): Promise<NewsAnalysisReadView> {
  try {
    if (itemId.trim() === '') return { state: 'none' }
    const lookup = newsInterpretationRunLookup(deps.repository, itemId, deps.dedupeKeyOf?.(itemId))
    const answered = lookup.matchedRuns.find(entry => entry.run.status === 'succeeded')
    if (answered === undefined) {
      // 候选快照读不出来且没有可确认的匹配：按明确失败处理，不静默成「没有判读」。
      return lookup.snapshotUnreadable
        ? { state: 'failed', reason: 'news-interpretation-snapshot-unreadable' }
        : { state: 'none' }
    }
    // 摘要行会被保留策略删掉而运行行留下：成功但空节不是「有分析」，与判读读口同一口径。
    const summary = deps.repository.getSummaryForRun(answered.run.id)
    if (summary === undefined) return { state: 'none' }
    const core = newsAnalysisCoreOf({
      payload: summary as unknown as Readonly<Record<string, unknown>>,
      facts: answered.snapshot.facts,
      language: deps.language ?? 'zh-CN',
      vocabulary: deps.vocabulary,
      ...(deps.judgementOf === undefined ? {} : { judgementOf: deps.judgementOf }),
      ...(deps.magnitudeOf === undefined ? {} : { magnitudeOf: deps.magnitudeOf }),
      ...(deps.materialsOf === undefined ? {} : { materialsOf: deps.materialsOf })
    })
    const detail = detailViewOf(core)
    return detail === undefined ? { state: 'empty' } : { state: 'available', detail }
  } catch (error) {
    return { state: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
}
