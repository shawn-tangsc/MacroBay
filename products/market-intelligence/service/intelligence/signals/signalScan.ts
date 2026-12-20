import type { EventGroupType } from '@capabilities/briefing/browser'
import { moduleSignalPolicy } from '@capabilities/briefing/browser'
import { planSignalScan as planPlatformSignalScan } from '@platform/ai/analysis-run/run/signalScan'
import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { moduleSignalEvidencePolicy } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'

/**
 * 产品侧绑定：引擎在 `platform/ai/analysis-run/run/signalScan`，这里只把本产品的模块板位与
 * 证据成员上限交给它。切批规则：其余模块按证据上限切，舆情一条一批（一次运行只讲一件事）。
 */
export type SignalScanBatch = Readonly<{
  moduleId: SignalWithWindow['signal']['moduleId']
  groupType: EventGroupType
  signals: readonly SignalWithWindow[]
}>

export type SignalScanPlan = Readonly<{
  scanned: number
  eligible: number
  skipped: Readonly<{ low: number; unreadable: number; ownedElsewhere: number }>
  batches: readonly SignalScanBatch[]
}>

export function planSignalScan(entries: readonly SignalWithWindow[]): SignalScanPlan {
  const maxMembers = moduleSignalEvidencePolicy.maximumMemberKeys
  return planPlatformSignalScan(entries, {
    moduleBoards: moduleSignalPolicy.moduleBoards,
    maxMembers,
    batchSizeFor: moduleId => moduleId === 'news-sentiment' ? 1 : maxMembers
  })
}
