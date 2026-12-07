import { describeRequestRefusal } from './marketAnalysisRequestRefusal'
import { marketAnalysisLatestAttemptFields } from './marketAnalysisLatestAttemptFields'
import { MARKET_ANALYSIS_IPC_METHODS } from '../../../contracts/marketAnalysisIpcContracts'
import { pageRejectionDetail } from './marketAnalysisTimelinePageRejection'
import { sanitizeDetail, sanitizePage, sanitizeSettings } from './marketAnalysisTimelineSanitizers'
import { isCanonicalTime, isExactRecord, isText } from './marketAnalysisSanitizerPrimitives'
import { listUnavailable, readFailureReason, unavailable, type MarketAnalysisTimelineListUnavailable, type MarketAnalysisTimelineReadFailure } from './marketAnalysisTimelineReadFailure'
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

/**
 * 读失败要留具名诊断（用户 2026-12-07 16:0x：时间轴报「读取失败」，`app.log` 里什么都搜不到）。
 *
 * 三类必须分得开：IPC 拒绝（主进程抛）、渲染侧校验器把返回判死（sanitizer）、运行时没起来。
 * 渲染层的 `console.warn` 会进 `app.log`（与 `[mi-analysis-request-refused]` 同一条路），
 * 所以这里只留一行结构化事实，界面文案仍走既有四态。
 */
function timelineReadFailed(code: string, detail: string): MarketAnalysisTimelineListUnavailable {
  console.warn(JSON.stringify({ marker: 'MI_TIMELINE_READ_FAILED', code, detail: detail.slice(0, 300) }))
  return listUnavailable(code as MarketAnalysisTimelineReadFailure)
}

export const marketAnalysisTimelineClient: MarketAnalysisTimelineClient = {
  async getSettings() {
    try {
      if (!window.platform?.products?.invoke) return undefined
      const value = await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getSettings, {})
      return sanitizeSettings(value)
    } catch {
      return undefined
    }
  },
  async saveSettings(patch) {
    try {
      if (!window.platform?.products?.invoke) return { state: 'refused', reason: 'failed' }
      const saved = sanitizeSettings(await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.saveSettings, patch))
      return saved ? { state: 'saved', settings: saved } : { state: 'refused', reason: 'failed' }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('analysis-model-unconfigured')) return { state: 'refused', reason: 'model-unconfigured' }
      if (message.includes('analysis-model-unavailable')) return { state: 'refused', reason: 'model-unavailable' }
      return { state: 'refused', reason: 'failed' }
    }
  },
  async listTimeline(input = {}) {
    try {
      // 没有 preload 桥就是模块没起来，与「读到了但没内容」是两件事。
      if (!window.platform?.products?.invoke) return timelineReadFailed('product-runtime-unavailable', 'preload-bridge-missing')
      const raw = await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.listTimeline, input)
      const page = sanitizePage(raw)
      // 服务端答了、渲染侧判死：这是**第三种**失败（既不是 IPC 拒绝，也不是没有内容），
      // 以前它只表现为一句「读取失败」，事后分不清是主进程还是校验器。
      return page ?? timelineReadFailed('read-failed', `sanitizer-rejected:${pageRejectionDetail(raw)}`)
    } catch (error) {
      // 原因不吞：吞掉就变成一句无原因的「读不到」，界面只能靠猜，最后画成「暂无」。
      return timelineReadFailed(readFailureReason(error), error instanceof Error ? error.message : String(error))
    }
  },
  async getLatestAttempt() {
    try {
      const value = await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getLatestAttempt, {})
      // 键集只有一份（`marketAnalysisLatestAttemptFields`），与服务端投影配对；漏登记会让它静默返回 null。
      if (!isExactRecord(value, marketAnalysisLatestAttemptFields) || !isText(value.id) ||
        !['queued', 'running', 'succeeded', 'invalid-output', 'failed', 'cancelled', 'stale', 'superseded'].includes(value.status as string) ||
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
      const result = await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis, payload)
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
  },
  async getDetail(entry) {
    if (!entry.analysisRunId) return unavailable()
    // 失败行从来没有摘要（`summaryRef` 为空）：这时只读运行那一半，界面据此换成失败视图。
    // 把它们挡在这里，读者就只剩一行「解析失败」——没有任何入口问「为什么」。
    if (!entry.summaryRef) {
      try {
        if (!window.platform?.products?.invoke) return unavailable()
        const run = await window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getAnalysisRun, { id: entry.analysisRunId })
        return sanitizeDetail(entry, run, undefined, []) ?? unavailable()
      } catch {
        return unavailable()
      }
    }
    try {
      if (!window.platform?.products?.invoke) return unavailable()
      const [run, summary, predictions] = await Promise.all([
        window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getAnalysisRun, { id: entry.analysisRunId }),
        window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getSummary, { id: entry.summaryRef }),
        window.platform.products.invoke(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.listPredictions, { summaryId: entry.summaryRef })
      ])
      return sanitizeDetail(entry, run, summary, predictions) ?? unavailable()
    } catch {
      return unavailable()
    }
  }
}