import { MARKET_ANALYSIS_IPC_METHODS } from '../../../contracts/marketAnalysisIpcContracts'

const PRODUCT_ID = 'market-intelligence'

/** 这次运行的会话：要么有 id，要么明确没有。读失败也走 `none`——入口不出现，不假装会话在。 */
export type AnalysisRunSessionRead = Readonly<{ state: 'available'; sessionId: string } | { state: 'none' }>

/**
 * 模型原始输出的一条（服务侧已脱敏、已限长）。`state` 把「没留下」「读不出」「被扣下」分开：
 * 三种都是事实，合成一句「没有」就是把读不到写成没有。
 */
export type AnalysisRunRawOutputCall = Readonly<{
  callIndex: number
  callKind: string
  outputStatus: string
  state: 'available' | 'corrupt' | 'withheld' | 'absent'
  text: string | null
  redacted: boolean
  truncated: boolean
}>

export type AnalysisRunRawOutputRead =
  | Readonly<{ state: 'available'; calls: readonly AnalysisRunRawOutputCall[] }>
  /** 读不到（IPC 失败）：界面给错误面与重试，不画成空。 */
  | Readonly<{ state: 'unavailable' }>

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export async function readAnalysisRunSession(runId: string): Promise<AnalysisRunSessionRead> {
  try {
    if (!window.platform?.products?.invoke) return { state: 'none' }
    const value = await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getAnalysisRunSession, { id: runId })
    if (typeof value === 'object' && value !== null && 'sessionId' in value) {
      const sessionId = (value as { sessionId?: unknown }).sessionId
      return isText(sessionId) ? { state: 'available', sessionId } : { state: 'none' }
    }
    return { state: 'none' }
  } catch {
    return { state: 'none' }
  }
}

export async function readAnalysisRunRawOutput(runId: string): Promise<AnalysisRunRawOutputRead> {
  try {
    if (!window.platform?.products?.invoke) return { state: 'unavailable' }
    const value = await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getAnalysisRunIo, { id: runId })
    const calls = (value as { calls?: unknown }).calls
    if (!Array.isArray(calls)) return { state: 'unavailable' }
    const parsed: AnalysisRunRawOutputCall[] = []
    for (const candidate of calls) {
      if (typeof candidate !== 'object' || candidate === null) return { state: 'unavailable' }
      const row = candidate as Record<string, unknown>
      const state = row.state
      if (typeof row.callIndex !== 'number' || !['available', 'corrupt', 'withheld', 'absent'].includes(state as string)) {
        return { state: 'unavailable' }
      }
      parsed.push({
        callIndex: row.callIndex,
        callKind: typeof row.callKind === 'string' ? row.callKind : '',
        outputStatus: typeof row.outputStatus === 'string' ? row.outputStatus : '',
        state: state as AnalysisRunRawOutputCall['state'],
        text: typeof row.text === 'string' ? row.text : null,
        redacted: row.redacted === true,
        truncated: row.truncated === true
      })
    }
    return { state: 'available', calls: parsed }
  } catch {
    return { state: 'unavailable' }
  }
}
