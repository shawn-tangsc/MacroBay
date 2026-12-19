import type { AnalysisRequestState } from './marketAnalysisRequestState'

/**
 * 一次分析请求结束后留在列表上方的**一行状态说明**（不是错误横幅）。
 *
 * 单独一份的原因有两个：这些句子各自只对应一个请求状态，放在时间轴里就是一张十来行的
 * `状态 → 句子` 表；而时间轴那份文件已经顶到体积门禁（501 行），表放在这里，加一档状态
 * 只改这张表，不再往时间轴里塞条件。
 *
 * 两条条件要留意：
 * - `still-running` 与 `already-available` **不再**只在有记录时出现：列表空着时点「立即分析」
 *   同样会走到这两档，静默就是「点了没反应」（用户 2026-12-09，与 11-29 批过的同形）；
 * - `provider-not-ready` 不能挂在「已有记录」上：没有模型时一屏可能一条都没有，否则读者点了没反应。
 */
export type AnalysisRequestStatusNoteText = Readonly<{
  analysisRefreshAlreadyAvailable: string
  /** 周档：本周那一次已经跑过（手动与定时共用同一条），不是失败。 */
  analysisWeeklyAlreadyRan: string
  analysisServiceNotReady: string
  analysisProviderNotReady: string
  analysisInsufficientEvidence: string
  /** 独立页头（首页）专用：那里没有列表的空态块，也没有错误横幅。 */
  initialAnalysisUnavailable: string
  analysisRefreshFailed: string
  /** 运行结束了但没有产出、且不是失败（stale/skipped/cancelled/superseded）。 */
  attemptFailed: string
  analysisPublished: string
  analysisStillRunning: string
  /** 冻结排上了但还没结束：这是「在跑」，不是失败。 */
  analysisPreparing: string
  /** 冻结链的内部校验没过：重试不会自己好。 */
  analysisInternalFailure: string
  /** 这次刷新没读出来、旧条目还在：读者看到的是上一次的读数，必须说出来。 */
  analysisRefreshStale: string
}>

export function AnalysisRequestStatusNote(input: Readonly<{
  requestState: AnalysisRequestState
  hasEntries: boolean
  /** 列表里有条目、但这一次刷新没读出来：此时屏幕上的是上一次的读数。 */
  listStale: boolean
  text: AnalysisRequestStatusNoteText
  /**
   * 独立页头（首页，§9.12）：这一行是唯一一块能说话的地方——没有空态块、没有错误横幅。
   *
   * 缺省（时间轴）保持原来的分工：`not-ready` 只在有记录时说，`unavailable` 由空态块说，
   * `failed` 由横幅说；这里不许替它们重复一遍（一屏只许一处提示）。
   */
  standalone?: boolean
}>): React.ReactElement | null {
  const { listStale, requestState, hasEntries, text, standalone = false } = input
  const para = (role: 'status' | 'alert', sentence: string): React.ReactElement =>
    <p role={role} className="mi-analysis-timeline__state">{sentence}</p>
  switch (requestState) {
    case 'published':
      // 成功要有句子：此前它折成 `idle`、这里返回 null，读者经历的是「转圈消失、什么都没发生」。
      return para('status', text.analysisPublished)
    case 'already-available':
      return para('status', text.analysisRefreshAlreadyAvailable)
    case 'weekly-already-ran':
      // 周档一周一份：这次点击没有排新的运行，也不该说成没跑成。
      return para('status', text.analysisWeeklyAlreadyRan)
    case 'not-ready':
      return hasEntries || standalone ? para('status', text.analysisServiceNotReady) : null
    case 'provider-not-ready':
      return para('status', text.analysisProviderNotReady)
    case 'insufficient-evidence':
      return para('status', text.analysisInsufficientEvidence)
    case 'still-running':
      return para('status', text.analysisStillRunning)
    case 'preparing':
      return para('status', text.analysisPreparing)
    case 'internal-failure':
      return para('alert', text.analysisInternalFailure)
    case 'unavailable':
      // 时间轴：这一档由空态块里那颗「生成首次分析」的按钮负责说，这里不重复。
      return standalone ? para('status', text.initialAnalysisUnavailable) : null
    case 'failed':
      // 时间轴：失败由错误横幅说（它带原因与关闭），这里不重复；首页没有横幅，由这一行说。
      return standalone ? para('status', text.analysisRefreshFailed) : null
    case 'not-published':
      // 非失败终态：不套「这次没跑成 / 可以重试」。时间轴由尝试行的中性 status 行说，首页在这里说。
      return standalone ? para('status', text.attemptFailed) : null
    default:
      // 没有别的句子要说时才轮到这一行：横幅与上面那些状态句都更具体，两条叠在一起，
      // 读者要读两遍才知道自己到底在不在等（用户 2026-12-01：一屏只许一处提示）。
      return listStale ? para('status', text.analysisRefreshStale) : null
  }
}
