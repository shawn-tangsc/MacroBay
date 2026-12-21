import { describeRequestRefusal } from './marketAnalysisRequestRefusal'
import { marketAnalysisLatestAttemptFields } from '@platform/ai/analysis-run/read/marketAnalysisLatestAttemptFields'
import { ANALYSIS_RUN_IPC_METHODS } from '@platform/ai/analysis-run/contracts/analysisRunIpcMethods'
import { isCanonicalTime, isExactRecord, isText } from '@platform/ai/analysis-run/read/marketAnalysisSanitizerPrimitives'
import type { MarketAnalysisAttempt, MarketAnalysisTimelineClient } from './marketAnalysisTimelineViews'

// 「渲染层能认哪些触发原因码」随校验器一起搬进了 `marketAnalysisTimelineSanitizers`；
// 这一处对外名字与路径不变（多处引用从这里取）。
export { explainableTriggerReasonCodes } from './marketAnalysisTimelineSanitizers'

// 视图形状与读接口的声明搬进了 `marketAnalysisTimelineViews`；这个路径仍原样转出，
// 调用点一处不用改。
export type {
  MarketAnalysisAttempt,
  MarketAnalysisChangeView,
  MarketAnalysisFailedRunDetail,
  MarketAnalysisRequestRefusalView,
  MarketAnalysisRunDetail,
  MarketAnalysisSettingsPatch,
  MarketAnalysisSettingsSaveResult,
  MarketAnalysisSettingsView,
  MarketAnalysisTimelineClient,
  MarketAnalysisTimelineDetail,
  MarketAnalysisTimelineEntry,
  MarketAnalysisTimelinePage,
  MarketAnalysisTriggerStatus
} from './marketAnalysisTimelineViews'

const PRODUCT_ID = 'market-intelligence'

export const marketAnalysisTimelineClient: MarketAnalysisTimelineClient = {
  async getLatestAttempt() {
    try {
      const value = await window.platform.products.invoke(PRODUCT_ID, ANALYSIS_RUN_IPC_METHODS.getLatestAttempt, {})
      // 键集只有一份（`marketAnalysisLatestAttemptFields`），与服务端投影配对；漏登记会让它静默返回 null。
      if (!isExactRecord(value, marketAnalysisLatestAttemptFields) || !isText(value.id) ||
        !['queued', 'running', 'succeeded', 'invalid-output', 'failed', 'cancelled', 'stale', 'superseded', 'skipped'].includes(value.status as string) ||
        (value.failureCode !== null && !isText(value.failureCode)) || !isCanonicalTime(value.queuedAt) ||
        !Number.isSafeInteger(value.evidenceCount) || Number(value.evidenceCount) < 0) return null
      return value as MarketAnalysisAttempt
    } catch { return null }
  },
  async requestInitialAnalysis(retryRunId, mode = 'initial', eventGroupId, moduleId) {
    try {
      if (!window.platform?.products?.invoke) return { state: 'unavailable', reason: 'failed' }
      // 选了链路才带 `moduleId`：不带就还是老载荷（逐字不变），默认项因此不是新形状。
      const withModule = moduleId === undefined ? {} : { moduleId }
      const payload = eventGroupId ? { eventGroupId, ...withModule } : retryRunId ? { retryRunId } : mode === 'refresh' ? { mode, ...withModule } : {}
      const result = await window.platform.products.invoke(PRODUCT_ID, ANALYSIS_RUN_IPC_METHODS.requestInitialAnalysis, payload)
      // 入队的对象有两种：一条条目，或一整组（模块信号与定时盘口建的组没有条目）。两种都认，
      // 但不接受别的形状——第三个键、空串都不算，免得把「服务端改了契约」当成成功。
      // 第三个键只认 `preparing: true`：冻结排上了但还没结束。它与「已入队」分开，界面才说得出口
      // 「正在准备，不用再点」。别的第三个键仍是「认不出的回答」，不许当成功。
      const preparing = result !== null && typeof result === 'object' && !Array.isArray(result) &&
        (result as { preparing?: unknown }).preparing === true
      const extra = preparing ? ['preparing'] : []
      if (isExactRecord(result, ['itemId', 'queued', ...extra]) && isText(result.itemId) && result.queued === true) {
        return { state: 'queued', itemId: result.itemId, ...(preparing ? { preparing: true as const } : {}) }
      }
      if (isExactRecord(result, ['eventGroupId', 'queued', ...extra]) && isText(result.eventGroupId) && result.queued === true) {
        return { state: 'queued', eventGroupId: result.eventGroupId, ...(preparing ? { preparing: true as const } : {}) }
      }
      return { state: 'unavailable', reason: 'failed' }
    } catch (error) {
      // 归因与原始错误的留痕都在 `describeRequestRefusal`：它会把名字/消息写进 app.log。
      return { state: 'unavailable', reason: describeRequestRefusal(error, window.location?.pathname ?? '') }
    }
  }
}
