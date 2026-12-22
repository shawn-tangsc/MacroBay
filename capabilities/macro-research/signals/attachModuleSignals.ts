import type { OpenInterestHistoryResult, OpenInterestWindow } from '@capabilities/derivatives/browser'
import type { CapitalConditionsSnapshotResult, FundingRateHistoryResult, SentimentOptionsCardQueryInput, SentimentOptionsCardResult } from '@capabilities/intelligence/browser'
import { isCanonicalSignalTime, type ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { SignalWithWindow } from '@capabilities/intelligence'
import { sentimentOptionsCardPolicy } from '@capabilities/sentiment'
import { createFundingSignFlipSignalQuery, createOpenInterestSignalQuery } from '@capabilities/derivatives/browser'
import { createEtfFlowAnomalySignalQuery } from '@capabilities/funds-ledger/browser'
import { createCalendarSignalQuery } from '@capabilities/event-watch'
import type { ModuleSignalProducer as SharedModuleSignalProducer } from '@capabilities/shared-contracts'
import { createCapitalStablecoinSignalQuery } from '@capabilities/funds-ledger'
import { createFearGreedSignalQuery } from '@capabilities/sentiment'
import { createUstRatesSignalQuery } from './ustRatesSignal'
import { normalizeMacroRouteMonths, queryMacroRoute, type MacroRouteQuery } from '../public-query/macroRouteQuery'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import type { PolicyPathContextRead } from '../policy-path/policyPathQueryService'
import type { ModuleSignalAnalysisRead } from '@platform/ai/analysis-run/store/signalAnalysisRead'
import {
  attachModuleSignals as attachPlatformModuleSignals,
  type SignalAnalysisReader
} from '@platform/ai/analysis-run/run/attachModuleSignals'

export type { SignalAnalysisReader }

type ModuleSignalProducer = SharedModuleSignalProducer<ModuleSignalModuleId>

/**
 * The two readers behind `queryModuleSignals`, kept out of the public-query file.
 *
 * That file is a documented seam other lines read; it is also a file-size baseline that may only
 * shrink, and every leg that joins the list would otherwise add to it. The list itself stays here,
 * next to the legs it wires, so a new leg is an addition to this file and not to the seam.
 *
 * 装配与分发机制在 `@platform/ai/analysis-run/run/attachModuleSignals`；这里只负责一件事：
 * 从各能力公开入口拼出本产品今天能回答的 producer 列表，注入平台。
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
export function attachModuleSignals(host: ModuleSignalHost & {
  addSignalAnalysisReader: (reader: SignalAnalysisReader) => void
  queryModuleSignalRead: (input: Readonly<{ asOf: string }>) => Promise<ModuleSignalAnalysisRead>
}): void {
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
  attachPlatformModuleSignals(host, { producers, isCanonicalAsOf: isCanonicalSignalTime })
}
