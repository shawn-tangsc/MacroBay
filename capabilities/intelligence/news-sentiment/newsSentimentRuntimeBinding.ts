import { registerCapabilityQuerySignalProducer } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'

import { configuredIntelligenceSelfRuntime } from '../analysis/intelligenceRuntime'
import type { SignalRequestPort } from '../contracts/newsSentimentPorts'
import {
  setNewsSentimentAnalysisPorts,
  setNewsSentimentAnalysisTrigger,
  setNewsSentimentDispatchSweeper,
  setNewsSentimentEscalationTrigger
} from './newsSentimentAutoAnalysisReader'
import { newsSentimentEventTriggers } from './newsSentimentEventTriggers'
import { newsSentimentSignalReaders } from './newsSentimentSignalReaders'
import { createNewsSentimentSignalQuery } from './newsSentimentSignals'
import { createNewsSentimentAnalysisPorts } from './newsSentimentPortAdapters'
import { applyTriggerOutcomeToDispatch, succeededItemIdsOfRuns, sweepNewsAnalysisDispatches } from './newsSentimentDispatch'
import { LEGACY_DISPATCH_MIGRATION_ID } from './newsAnalysisDispatchStore'

/**
 * 新闻线的四处晚绑定（2026-12-22 线上故障恢复）：
 * 分析运行时与冷启动基线都在能力 configure 之后才建出来，所以判定落库即排、升级即排、卡片自动
 * 分析读口与信号列表这几条线必须等 AR 运行时就绪后由装配处调用本入口挂上。能力包自己持有
 * 自建运行时（新闻库/待升级表从那里现取），产品只交 AR 运行时的那两件与基线，不做任何判定。
 *
 * 旧装配（已删的 `intelligenceModuleRuntimes.ts`）的四段等价接线：
 * 1. `setNewsSentimentAnalysisPorts(createNewsSentimentAnalysisPorts(repository))`；
 * 2. `newsSentimentEventTriggers({ requestAnalysis, enabledAt: baseline?.read, markEscalationHandled, log })`
 *    → `setNewsSentimentAnalysisTrigger` / `setNewsSentimentEscalationTrigger`；
 * 3. `registerCapabilityQuerySignalProducer('intelligence', createNewsSentimentSignalQuery(...))`。
 */
export type NewsSentimentAnalysisBindingInput = Readonly<{
  /** AR 运行仓储：账本与运行状态读口（卡片自动分析读「哪一步了」）；可选运行列表/触发行用于旧行迁移对账。 */
  repository: Parameters<typeof createNewsSentimentAnalysisPorts>[0] & Readonly<{
    listRuns?: () => readonly Readonly<{ id: string; status: string }>[]
    triggerOf?: (runId: string) => Readonly<{ changeHash: string }> | undefined
  }>
  /** AR 信号分析入口：判定落库/升级行写下后立刻排一次分析。 */
  requestAnalysis: SignalRequestPort<'news-sentiment'>['request']
  /** 自动分析冷启动基线；缺省时新闻闸把每条判「还没启用」并各记一行，可见可查。 */
  baseline?: Readonly<{ read: () => string | undefined; init: (now: string) => string }>
  /** 结构化日志口（平台日志口）。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>

/** 由产品 AR 运行时装配在 `registerMarketAnalysisRuntime` 之后调用一次。 */
export function bindNewsSentimentAnalysisRuntime(input: NewsSentimentAnalysisBindingInput): void {
  const ports = createNewsSentimentAnalysisPorts(input.repository)
  setNewsSentimentAnalysisPorts(ports)

  // 新闻库在 configure 期由自建运行时持有；每次现取，库重建后仍指向新 store。
  const storeOf = () => configuredIntelligenceSelfRuntime()?.newsStore()
  // 旧 admission 行一次性迁移：已成功运行（item:<itemId> 账本）写 succeeded，其余写 terminal。
  const initialStore = storeOf()
  if (initialStore !== undefined) {
    const runs = input.repository.listRuns?.() ?? []
    const succeeded = succeededItemIdsOfRuns({
      runs,
      ...(input.repository.triggerOf === undefined ? {} : { triggerOf: input.repository.triggerOf })
    })
    const audit = initialStore.migrateLegacyAdmissionDispatches({
      migrationId: LEGACY_DISPATCH_MIGRATION_ID,
      now: new Date().toISOString(),
      succeededItemIds: succeeded
    })
    input.log?.('info', 'MI_NEWS_DISPATCH_LEGACY_MIGRATION', {
      migrationId: LEGACY_DISPATCH_MIGRATION_ID,
      ...audit
    })
  }

  const newsEventTriggers = newsSentimentEventTriggers({
    requestAnalysis: input.requestAnalysis,
    enabledAt: () => input.baseline?.read(),
    markEscalationHandled: (itemId, at) => storeOf()?.escalations?.markHandled(itemId, at),
    onOutcome: (record, outcome) => {
      const store = storeOf()
      if (store === undefined) return
      applyTriggerOutcomeToDispatch({
        store,
        itemId: record.itemId,
        outcome,
        now: new Date().toISOString()
      })
    },
    ...(input.log === undefined ? {} : {
      log: (line) => input.log?.('info', String(line.marker), line)
    })
  })
  void setNewsSentimentAnalysisTrigger(newsEventTriggers.analysis)
  setNewsSentimentEscalationTrigger(newsEventTriggers.escalation)
  setNewsSentimentDispatchSweeper(async () => {
    const store = storeOf()
    if (store === undefined) return undefined
    return sweepNewsAnalysisDispatches({
      store,
      ledger: ports.ledger,
      runs: ports.runs,
      requestAnalysis: input.requestAnalysis,
      now: () => new Date().toISOString(),
      ...(input.log === undefined ? {} : { log: input.log })
    })
  })

  /* 舆情这条腿：把「强到值得分析」的新闻喂进信号列表；闸不在这里，判据仍只有策略那一份。 */
  registerCapabilityQuerySignalProducer('intelligence', createNewsSentimentSignalQuery({
    ...newsSentimentSignalReaders(storeOf),
    readBaseline: () => input.baseline?.read() ?? input.baseline?.init(new Date().toISOString())
  }))
}
