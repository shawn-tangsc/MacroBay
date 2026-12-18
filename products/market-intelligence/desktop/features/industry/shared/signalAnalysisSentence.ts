import type { SignalAnalysisBadge } from '@capabilities/shared-contracts'

import { toSignalAnalysisBadge } from '../../../../contracts/signalAnalysisBadge'
import type { SignalAnalysisStateView } from '../../../../service/intelligence/analysis/signalAnalysisState'

/**
 * 「这条信号的分析到哪一步」那一句。
 *
 * 句子只从徽章的 `(state, reason, reasonDomain)` 拼：**三张码表分开查**，这是这条句子唯一容易
 * 做错的地方——`decision-ledger` 的原因来自账本行的 `reasonCode`（`signal-*` / `fuse-tripped`），
 * `analysis-run` 的原因来自运行失败码（`analysis-*`），`analysis-stop` 的原因来自运行中止原因表
 * （`run-cancelled` / `run-superseded` / `run-unrecognized` / `run-expired`）。合成一张，失败那次会
 * 拿 `analysis-*` 去账本表里查，查不到就渲染出「分析了但没成：」后面空着——有状态、没解释，比不给
 * 状态更糟。
 *
 * 码一律不上屏：查不到就落「原因没记录」，那是兜底，不该是常态。
 */
export type SignalAnalysisCopyPart =
  | { part: 'state' | 'stoppedReason'; code: string }
  | { part: 'skippedReason' | 'failedReason'; code: string }
  | { part: 'offByReader' }
  | { part: 'reasonUnknown' | 'separator' }

/** 由渲染层提供：键 → 句子，未知键返回空串。缺的句子在这里统一落到兜底。 */
export type SignalAnalysisCopyLookup = (query: SignalAnalysisCopyPart) => string

/** 服务侧状态 → 句子（旧入口，调用点不改）。 */
export function signalAnalysisSentence(view: SignalAnalysisStateView, lookup: SignalAnalysisCopyLookup): string | undefined {
  return signalAnalysisBadgeSentence(toSignalAnalysisBadge(view), lookup)
}

/** 徽章 → 句子：唯一实现，状态词、分隔符与原因表的选择都在这里。 */
export function signalAnalysisBadgeSentence(badge: SignalAnalysisBadge, lookup: SignalAnalysisCopyLookup): string | undefined {
  // 读者自己关掉的那一档优先：他关的，不是系统没跑；说成「还没轮到」会把责任指错。
  if (badge.state === 'unknown') return lookup({ part: 'offByReader' }) || lookup({ part: 'reasonUnknown' })
  // 「还在等」不是信息：还没轮到、已经排上队、账本里还没有这一行，一个字都不出现（连占位都不要）。
  // 界面只留两样东西——已经发生的结果，和为什么不分析。
  if (badge.state === 'not-analysed') return undefined
  const unknown = lookup({ part: 'reasonUnknown' })
  if (badge.state === 'analysed') return lookup({ part: 'state', code: 'published' }) || unknown
  // `read-failed`：按域选表。中止那三句本身就是完整句子，不再拼原因。
  if (badge.reasonDomain === 'analysis-stop') {
    return lookup({ part: 'stoppedReason', code: badge.reason }) || unknown
  }
  const stateCode = badge.reasonDomain === 'decision-ledger' ? 'skipped' : 'failed'
  const state = lookup({ part: 'state', code: stateCode }) || unknown
  const code = badge.reason
  if (badge.reasonDomain === 'decision-ledger') {
    return `${state}${lookup({ part: 'separator' })}${lookup({ part: 'skippedReason', code }) || unknown}`
  }
  return `${state}${lookup({ part: 'separator' })}${lookup({ part: 'failedReason', code }) || unknown}`
}
