import type { OpenInterestHistoryResult, OpenInterestWindow } from '../../../contracts/openInterestHistory'
import type { CapitalConditionsSnapshotResult, FundingRateHistoryResult, SentimentOptionsCardQueryInput, SentimentOptionsCardResult } from '../../../contracts/intelligenceQueryContracts'
import { isCanonicalSignalTime } from '../../../contracts/moduleSignal'
import type { SignalWithWindow } from '../../../contracts/moduleSignalEvidence'
import type { MacroRouteQuery } from '../public-query/macroRouteQuery'
import { normalizeMacroRouteMonths, queryMacroRoute } from '../public-query/macroRouteQuery'
import { sentimentOptionsCardPolicy } from '../public-query/sentimentOptionsCardPolicy'
import { createCalendarSignalQuery, createEtfFlowAnomalySignalQuery, createFundingSignFlipSignalQuery, createOpenInterestSignalQuery, type ModuleSignalProducer } from './moduleSignalQuery'
import { createCapitalStablecoinSignalQuery } from './capitalStablecoinSignal'
import { createFearGreedSignalQuery } from '@capabilities/sentiment'
import { createUstRatesSignalQuery } from './ustRatesSignal'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import type { PolicyPathContextRead } from '../policy-path/policyPathQueryService'
import { assembleSignalAnalysisRead, type ModuleSignalAnalysisRead } from '../analysis/signalAnalysisRead'
import type { SignalTriggerLedgerState } from '../analysis/signalAnalysisState'

/**
 * The two readers behind `queryModuleSignals`, kept out of the public-query file.
 *
 * That file is a documented seam other lines read; it is also a file-size baseline that may only
 * shrink, and every leg that joins the list would otherwise add to it. The list itself stays here,
 * next to the legs it wires, so a new leg is an addition to this file and not to the seam.
 */
export type ModuleSignalHost = {
  queryOpenInterestHistory: (input: Readonly<{ asOf: string; window: OpenInterestWindow }>) => Promise<OpenInterestHistoryResult>
  /** The funding card's own settlement-point read: the sign-flip leg judges the points the card draws. */
  queryFundingRateHistory: (input: Readonly<{ asOf: string }>) => Promise<FundingRateHistoryResult>
  /** The panel's own snapshot read: the ETF leg judges the rows the card already draws. */
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
  /** 恐惧贪婪卡自己的读数（指数两天 + 偏斜两天）：信号判的就是卡上那两个数。 */
  querySentimentOptionsCard: (input: SentimentOptionsCardQueryInput) => Promise<SentimentOptionsCardResult>
  queryModuleSignals: (input: Readonly<{ asOf: string }>) => Promise<readonly SignalWithWindow[]>
  addModuleSignalProducer: (producer: ModuleSignalProducer) => void
  /**
   * 国债曲线与利率路径这两条腿读的两个现成口：市场状态块画的日频曲线（含 10Y−2Y 利差），与政策
   * 路径卡的盘口概率。
   *
   * **可选**，因为迟绑定：`publicQueryService` 在 bootstrap 里才把 store 注入进来，而一些窄测试只
   * 需要别的腿。两个都在时才挂这条腿——「一条腿能回答的时候才加入列表」是这份文件本来的规矩，
   * 挂一条永远 `read-failed` 的腿只会让扫描的「读不到」计数天天有数。
   */
  queryMacroRatesSnapshot?: () => MacroRatesSnapshot | undefined
  queryPolicyPath?: (input: Readonly<{ asOf: string }>) => Promise<PolicyPathContextRead>
} & MacroRouteQuery

/**
 * 「这条信号的分析到哪一步」的读取口，迟绑定。
 *
 * 与 `addModuleSignalProducer` 同一个理由：存储是 bootstrap 里才建出来的，服务层留挂载点、
 * 装配时注入。IPC 那层永远不知道账本和运行表的存在。
 *
 * 整个屏幕**恒定两次查询**：账本一次、运行一次，不按行查。
 */
export type SignalAnalysisReader = Readonly<{
  rows: (changeHashes: readonly string[]) => readonly SignalTriggerLedgerState[]
  runs: (runIds: readonly string[]) => Readonly<Record<string, { status: string; failureCode: string | null }>>
  analysisOffByReader: () => boolean | Promise<boolean>
}>

export function attachModuleSignals(host: ModuleSignalHost & {
  addSignalAnalysisReader: (reader: SignalAnalysisReader) => void
  queryModuleSignalRead: (input: Readonly<{ asOf: string }>) => Promise<ModuleSignalAnalysisRead>
}): void {
  let analysisReader: SignalAnalysisReader | undefined
  host.addSignalAnalysisReader = (reader) => { analysisReader = reader }
  // A separate method, never a change to the old one: the callers switch together, later.
  host.queryModuleSignalRead = async (queryInput) => {
    const entries = await host.queryModuleSignals(queryInput)
    // 没挂读口不是「读到了但没有状态」，而是这一版根本读不了状态：装配缺了（老进程、半更新）。
    // 报 `contract-invalid`，句子说「这次没查到」——绝不说「下次刷新会再读」，那对装配缺失是不成立的承诺。
    if (!analysisReader) return { state: 'unavailable', failureCode: 'contract-invalid' }
    const changeHashes = [...new Set(entries.map(entry => entry.signal.dedupeKey))]
    const rows = analysisReader.rows(changeHashes)
    const runs = analysisReader.runs(rows.flatMap(row => row.analysisRunId ? [row.analysisRunId] : []))
    return assembleSignalAnalysisRead({
      signals: entries,
      droppedInvalid: 0,
      store: { listLatestSignalLedgerStates: () => rows, getRunsByIds: () => runs },
      analysisOffByReader: await analysisReader.analysisOffByReader()
    })
  }
  // The legs that can answer a signal today, each an addition to this list rather than a second
  // read of its own: the ETF and stablecoin legs read the snapshot the capital-conditions card
  // already draws.
  const producers: ModuleSignalProducer[] = [
    createOpenInterestSignalQuery({ readHistory: input => host.queryOpenInterestHistory(input) }),
    // 费率的符号反转与持仓的强平是两条规则、两个模块；读的都是各自卡片已经画出来的那份数据。
    createFundingSignFlipSignalQuery({ readHistory: input => host.queryFundingRateHistory(input) }),
    createEtfFlowAnomalySignalQuery({ readSnapshot: input => host.queryCapitalConditionsSnapshot(input) }),
    // 资金面（稳定币总量与净流）：与 ETF 那条读**同一份**资金面快照，判的是每天都有的日历日序列。
    // 它不上卡片（今天的口径）：信号只走「信号 → 扫描 → 分析」，牌子仍是 ETF 那条的事；
    // 读取口也复用同一个，所以卡片、提醒与这里不可能各画一个数。
    createCapitalStablecoinSignalQuery({ readSnapshot: input => host.queryCapitalConditionsSnapshot(input) }),
    // 恐惧贪婪（指数与偏斜）：与卡片读同一份读数，判的是「相邻两个日桶」的差。
    // 时区固定传 UTC：规则判的是 UTC 日桶（账本与桶键都用 UTC），卡片上的「几天前」这段文案
    // 不参与判定；传读者的时区会让同一份数据在不同读者的时区里落进不同的桶。
    createFearGreedSignalQuery({
      readCard: input => host.querySentimentOptionsCard({
        asOf: input.asOf,
        windowDays: sentimentOptionsCardPolicy.windowDays[0],
        timeZone: 'UTC'
      })
    }),
    // The calendar's own trigger key stays the only one that spends a call; this leg exists so the
    // chip and the analysis name the same release the same way.
    // 国债曲线与利率路径（用户 2026-12-06 拍板：两条规则同挂 `ust-rates`，不拆模块）。曲线读市场
    // 状态块同一份日频收盘、利差读快照里算好的那一条（不在这里再减一遍）；路径读政策路径卡的盘口。
    ...(host.queryMacroRatesSnapshot !== undefined && host.queryPolicyPath !== undefined
      ? [createUstRatesSignalQuery({
        readRates: () => host.queryMacroRatesSnapshot!(),
        readPolicyPath: input => host.queryPolicyPath!(input)
      })]
      : []),
    createCalendarSignalQuery({
      // A side we could not read must surface as an unavailable signal, not as a quiet market:
      // throwing here is the leg's existing "reported as failed" path (moduleSignalQuery.ts).
      readObservations: async ({ asOf }) => {
        const route = await queryMacroRoute(host, { asOf, months: normalizeMacroRouteMonths(asOf, null) })
        if (route.provider.state === 'unavailable') throw new Error(`calendar-unavailable:${route.provider.reasonCode ?? 'unknown'}`)
        return route.provider.facts
      }
    })
  ]
  host.addModuleSignalProducer = (producer) => { producers.push(producer) }
  host.queryModuleSignals = async (queryInput) => {
    if (!isCanonicalSignalTime(queryInput?.asOf)) return []
    // One leg that throws must not take the others down: each producer answers for itself, and a
    // failed read is already reported as an `unavailable` signal by the leg that owns it.
    const perProducer = await Promise.all(producers.map(async (producer) => {
      try {
        return await producer.query({ asOf: queryInput.asOf })
      } catch (error) {
        console.error('[signals] producer threw:', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
        return []
      }
    }))
    return perProducer.flat()
  }
}
