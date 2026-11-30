import type { AnalysisRequestState } from './marketAnalysisRequestState'

/**
 * 一次分析请求结束后留在列表上方的**一行状态说明**（不是错误横幅）。
 *
 * 单独一份的原因有两个：这些句子各自只对应一个请求状态，放在时间轴里就是一张十来行的
 * `状态 → 句子` 表；而时间轴那份文件已经顶到体积门禁（501 行），表放在这里，加一档状态
 * 只改这张表，不再往时间轴里塞条件。
 *
 * 两条条件要留意：
 * - `still-running` 与 `already-available` 只在已有记录时出现——列表空着时那是「首次分析」那块的事；
 * - `provider-not-ready` 不能挂在「已有记录」上：没有模型时一屏可能一条都没有，否则读者点了没反应。
 */
export type AnalysisRequestStatusNoteText = Readonly<{
  analysisRefreshAlreadyAvailable: string
  analysisServiceNotReady: string
  analysisProviderNotReady: string
  analysisInsufficientEvidence: string
  analysisStillRunning: string
  /** 冻结排上了但还没结束：这是「在跑」，不是失败。 */
  analysisPreparing: string
  /** 冻结链的内部校验没过：重试不会自己好。 */
  analysisInternalFailure: string
}>

export function AnalysisRequestStatusNote(input: Readonly<{
  requestState: AnalysisRequestState
  hasEntries: boolean
  text: AnalysisRequestStatusNoteText
}>): React.ReactElement | null {
  const { requestState, hasEntries, text } = input
  const para = (role: 'status' | 'alert', sentence: string): React.ReactElement =>
    <p role={role} className="mi-analysis-timeline__state">{sentence}</p>
  switch (requestState) {
    case 'already-available':
      return hasEntries ? para('status', text.analysisRefreshAlreadyAvailable) : null
    case 'not-ready':
      return hasEntries ? para('status', text.analysisServiceNotReady) : null
    case 'provider-not-ready':
      return para('status', text.analysisProviderNotReady)
    case 'insufficient-evidence':
      return para('status', text.analysisInsufficientEvidence)
    case 'still-running':
      return hasEntries ? para('status', text.analysisStillRunning) : null
    case 'preparing':
      return para('status', text.analysisPreparing)
    case 'internal-failure':
      return para('alert', text.analysisInternalFailure)
    default:
      return null
  }
}
