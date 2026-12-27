/**
 * 酉鸡 08:00 新档发布路径（IO）：把一次已校验的 `{ strategyCall }` + 冻结快照写成判断记录版本。
 *
 * 写入点唯一 = 这里：新版号取 `store.nextVersionOf(recordId)`（同记录 max+1；手动刷新另起版本），
 * 只追加不改写（同版本重复写 existing）；旧版可读、可对比。读数块/图表块随 `{recordId,version}`
 * 冻结写一次。失败抛具名错误（由分析运行记失败，不拿旧稿顶）。
 */
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'

import type { StrategyCallDraft } from '../analysis/strategyCallShape'
import type { RecordRevision } from '../contracts/verdictRecord'
import { marketOpenRecordIdOf } from '../contracts/verdictRecord'
import { currentMarketOpenVerdictStore } from '../entry/configureMarketOpenRuntime'
import { dailyOpenInstantFor } from '../jobs/dailyOpenSlot'
import { slotDedupeDay } from '../jobs/sessionSlotCoverage'
import { deriveDailyStrategyRevision, type DerivationSnapshot } from './dailyStrategyDerivation'
import { buildFrozenChartSeries } from './dailyStrategyChartSeries'
import { lateMinutesOf } from '../contracts/verdictRecord'
import { notifyMarketOpenVerdictReady } from '../notifications/verdictReadyNotifier'

export type PublishDailyStrategyInput = Readonly<{
  run: Pick<AnalysisRun, 'id' | 'triggerKey' | 'queuedAt'> & Readonly<{
    startedAt?: string | null
    completedAt?: string | null
  }>
  output: unknown
  snapshot: DerivationSnapshot
  now: string
  timeZone: string
}>

export type PublishDailyStrategyResult = Readonly<{
  recordId: string
  version: number
  revision: RecordRevision
}>

export function isStrategyCallOutput(value: unknown): value is Readonly<{ strategyCall: StrategyCallDraft }> {
  return typeof value === 'object' && value !== null && 'strategyCall' in value
}

export async function publishDailyStrategyVerdict(input: PublishDailyStrategyInput): Promise<PublishDailyStrategyResult> {
  const store = currentMarketOpenVerdictStore()
  if (store === undefined) throw new Error('market-open-publish-store-unconfigured')
  if (!isStrategyCallOutput(input.output)) throw new Error('market-open-publish-output-not-strategy-call')
  const scheduledSlot = dailyOpenInstantFor(input.run.queuedAt, input.timeZone)
  if (scheduledSlot === null) throw new Error('market-open-scheduled-for-unavailable')
  const recordId = marketOpenRecordIdOf(slotDedupeDay(scheduledSlot.at))
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const version = store.nextVersionOf(recordId)
    const derived = deriveDailyStrategyRevision({
      run: input.run,
      strategyCall: input.output.strategyCall,
      snapshot: input.snapshot,
      now: input.now,
      timeZone: input.timeZone,
      version
    })
    const outcome = store.appendRevision(derived.revision)
    if (outcome === 'unavailable') throw new Error('market-open-publish-store-write-failed')
    if (outcome === 'inserted') {
      store.appendReadingsBlock(derived.recordId, version, derived.readings)
      const charts = await buildFrozenChartSeries({
        asOf: derived.revision.dataCutoff,
        instruments: derived.revision.instruments.map((instrument) => instrument.instrument),
        priceBases: Object.fromEntries(derived.revision.instruments.map((instrument) => [
          instrument.instrument,
          {
            sourceId: instrument.priceBasis.sourceId,
            symbol: instrument.priceBasis.symbol,
            kind: instrument.priceBasis.kind,
            quoteCurrency: instrument.priceBasis.quoteCurrency
          }
        ])) as Readonly<Partial<Record<'btc' | 'eth', Readonly<{
          sourceId: string; symbol: string; kind: 'spot' | 'perp'; quoteCurrency: string
        }>>>>
      }).catch(() => derived.charts)
      store.appendChartSeriesBlock(derived.recordId, version, charts)
      const lateMinutes = derived.revision.manualRefresh === true
        ? 0
        : lateMinutesOf(derived.revision.publishedAt, derived.revision.scheduledFor)
      await notifyMarketOpenVerdictReady({
        revision: derived.revision, snapshot: input.snapshot, timeZone: input.timeZone, lateMinutes
      }).catch(() => false)
      return { recordId: derived.recordId, version, revision: derived.revision }
    }
    // 版本号被并发写占掉：重新取下一版号再写一次（最多三次）。
  }
  throw new Error('market-open-publish-version-conflict')
}

/** 测试/读侧辅助：把 snapshot 转成派生需要的形状。 */
export function derivationSnapshotOf(snapshot: EvidenceSnapshot & Readonly<{ missingDomains?: readonly string[] }>): DerivationSnapshot {
  return snapshot as DerivationSnapshot
}
