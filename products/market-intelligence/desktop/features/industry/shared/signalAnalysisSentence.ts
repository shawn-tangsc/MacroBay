import type { SignalAnalysisBadge } from '@capabilities/shared-contracts'

import {
  SIGNAL_ANALYSIS_UNRECORDED_REASON,
  toSignalAnalysisBadge
} from '../../../../contracts/signalAnalysisBadge'
import type { SignalAnalysisStateView } from '../../../../service/intelligence/analysis/signalAnalysisState'

/**
 * 「这条信号的分析到哪一步」那一句。
 *
 * 句子只从徽章的 `(state, reason, reasonDomain)` 拼，**三域四张表分开查**（顺序是行为的一部分）：
 *
 * | 域 | 域内顺序 | 表 |
 * |---|---|---|
 * | `decision-ledger`（skipped） | ①先把码当牌子常量查 ②再查账本判定原因 | `dashboard.signalAnalysis.boardReasons` → `portal.analysisTimeline.triggerStatus.reasons` |
 * | `analysis-run`（failed） | 只查一张 | `portal.analysisTimeline.failureReasons` |
 * | `analysis-stop`（stopped） | 只查一张，且不拼外层状态词 | `dashboard.signalAnalysis.stoppedReasons` |
 *
 * 合成一张表，失败那次会拿 `analysis-*` 去账本表里查，查不到就渲染出「分析了但没成：」后面空着——
 * 有状态、没解释，比不给状态更糟。码一律不上屏：查不到就落「原因没记录」，那是兜底，不该是常态。
 */
export type SignalAnalysisCopyPart =
  | { part: 'state' | 'stoppedReason'; code: string }
  | { part: 'skippedReason' | 'failedReason'; code: string }
  | { part: 'offByReader' }
  | { part: 'reasonUnknown' | 'separator' }

/** 由渲染层提供：键 → 句子，未知键返回空串。缺的句子在这里统一落到兜底。 */
export type SignalAnalysisCopyLookup = (query: SignalAnalysisCopyPart) => string

/** 文案表位置：三处入口各自成常量的理由见文件头那张表。 */
export const SIGNAL_ANALYSIS_COPY_PATHS = Object.freeze({
  base: 'pages.intelligence.portal.dashboard.signalAnalysis',
  triggerStatus: 'pages.intelligence.portal.analysisTimeline.triggerStatus',
  failureReasons: 'pages.intelligence.portal.analysisTimeline.failureReasons'
})

/** 真实查表：hook 与用例共用这一份，路径写错会立刻变成「原因没记录」而不是悄悄通过。 */
export function signalAnalysisCopyLookup(resolveText: (key: string) => string): SignalAnalysisCopyLookup {
  const { base, triggerStatus, failureReasons } = SIGNAL_ANALYSIS_COPY_PATHS
  return (query) => {
    if (query.part === 'offByReader') return resolveText(`${base}.offByReader`)
    if (query.part === 'state') return resolveText(`${base}.states.${query.code}`)
    if (query.part === 'stoppedReason') return resolveText(`${base}.stoppedReasons.${query.code}`)
    if (query.part === 'skippedReason') {
      // 牌子常量先查自己的表：它们不进时间轴闭集（没有任何账本行会带它们），账本那张表里也没有。
      return resolveText(`${base}.boardReasons.${query.code}`) || resolveText(`${triggerStatus}.reasons.${query.code}`)
    }
    if (query.part === 'failedReason') return resolveText(`${failureReasons}.${query.code}`)
    if (query.part === 'separator') return resolveText(`${base}.separator`)
    return resolveText(`${base}.reasonUnknown`)
  }
}

/** 服务侧状态 → 句子（旧入口，调用点不改）。 */
export function signalAnalysisSentence(view: SignalAnalysisStateView, lookup: SignalAnalysisCopyLookup): string | undefined {
  return signalAnalysisBadgeSentence(toSignalAnalysisBadge(view), lookup)
}

/** 徽章 → 句子：唯一实现，状态词、分隔符与原因表的选择都在这里。 */
export function signalAnalysisBadgeSentence(badge: SignalAnalysisBadge, lookup: SignalAnalysisCopyLookup): string | undefined {
  const unknown = lookup({ part: 'reasonUnknown' })
  switch (badge.state) {
    // 「还在等」不是信息：还没轮到、已排队、账本里还没有这一行，一个字都不出现（连占位都不要）。
    case 'not-analysed':
      return undefined
    // 读者自己关掉的那一档优先：他关的，不是系统没跑；说成「还没轮到」会把责任指错。
    case 'unknown':
      return lookup({ part: 'offByReader' }) || unknown
    case 'analysed':
      return lookup({ part: 'state', code: 'published' }) || unknown
    case 'read-failed': {
      // 原因缺失不拿阶段名冒充码：直接落兜底，免得哪天码表里出现同名键后句子静默改字。
      if (badge.reason === SIGNAL_ANALYSIS_UNRECORDED_REASON) return unknown
      if (badge.reasonDomain === 'decision-ledger') {
        const detail = lookup({ part: 'skippedReason', code: badge.reason }) || unknown
        // 已判但不达门槛的那一类自带结论（`signal-below-baseline`）：它就是完整句，
        // 不再拼「这次没有分析：」，否则真机上会出现两个冒号和前后矛盾。
        if (badge.reason === 'signal-below-baseline') return detail
        const state = lookup({ part: 'state', code: 'skipped' }) || unknown
        return `${state}${lookup({ part: 'separator' })}${detail}`
      }
      if (badge.reasonDomain === 'analysis-run') {
        const state = lookup({ part: 'state', code: 'failed' }) || unknown
        return `${state}${lookup({ part: 'separator' })}${lookup({ part: 'failedReason', code: badge.reason }) || unknown}`
      }
      if (badge.reasonDomain === 'analysis-stop') {
        // 中止那几句本身就是完整句子，不再拼原因。
        return lookup({ part: 'stoppedReason', code: badge.reason }) || unknown
      }
      // 第四域加进来时：这里必须编译报错，否则没人会记得把它接到句子层。
      const unreachableDomain: never = badge.reasonDomain
      return unreachableDomain
    }
    default: {
      const unreachableState: never = badge
      return unreachableState
    }
  }
}
