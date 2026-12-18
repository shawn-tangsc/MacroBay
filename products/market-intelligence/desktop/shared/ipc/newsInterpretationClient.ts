import {
  MARKET_ANALYSIS_IPC_METHODS,
  type NewsInterpretationReadResult,
  type NewsInterpretationRequestResult
} from '../../../contracts/marketAnalysisIpcContracts'
import type { NewsInterpretationRequestView as NewsInterpretationPortRequestView } from '@capabilities/intelligence/ui'

const PRODUCT_ID = 'market-intelligence'

/** 只读结果的三种真话 + 一种「这次没读到」：后者不冒充 none（那是「确实没有解读」）。 */
import type { NewsInterpretationReadView } from '@capabilities/intelligence'

export type { NewsInterpretationReadView }

/**
 * 按条「AI 解读」的只读客户端（R37）。
 *
 * 只做一件事：这条新闻当前有没有已有解读、它的证据指纹与此刻是否一致——决定菜单显示
 * 「查看 AI 解读」还是「再次解读」。写端点（`requestNewsInterpretation`）下一笔再接，
 * 这里**没有**任何触发分析的方法，免得读者点到一个会报未知方法的中间态。
 */
export const newsInterpretationClient = {
  async read(itemId: string): Promise<NewsInterpretationReadView> {
    try {
      if (!window.platform?.products?.invoke) return { state: 'unreadable', itemId }
      const result = await window.platform.products.invoke(
        PRODUCT_ID,
        MARKET_ANALYSIS_IPC_METHODS.readNewsInterpretation,
        { itemId }
      ) as NewsInterpretationReadResult
      if (result === null || typeof result !== 'object' || result.itemId !== itemId) return { state: 'unreadable', itemId }
      if (result.state !== 'none' && result.state !== 'available' && result.state !== 'in-flight') {
        return { state: 'unreadable', itemId }
      }
      return result
    } catch {
      return { state: 'unreadable', itemId }
    }
  }
}

/** 已有解读的正文：走既有的 `marketAnalysis.getSummary`，不新开读取路径。 */
export async function readInterpretationSummary(summaryId: string): Promise<readonly string[] | undefined> {
  try {
    if (!window.platform?.products?.invoke) return undefined
    const summary = await window.platform.products.invoke(
      PRODUCT_ID,
      MARKET_ANALYSIS_IPC_METHODS.getSummary,
      { id: summaryId }
    ) as { conclusion?: { summary?: unknown; change?: unknown; causalChain?: unknown } } | null
    const conclusion = summary?.conclusion
    if (conclusion === undefined || conclusion === null) return undefined
    return [conclusion.summary, conclusion.change, conclusion.causalChain]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
  } catch {
    return undefined
  }
}

/** 写端点的结果；传输层失败单独一档，不冒充业务码（读者的下一步不同）。 */
export type NewsInterpretationRequestView =
  | NewsInterpretationRequestResult
  | Readonly<{ state: 'unreachable'; itemId: string }>

/**
 * 可编译判据（2026-12-19）：产品写端点的每一种结局都能被能力端口
 * `NewsInterpretationRequestView` 表示。产品新增状态/收窄字段时这里编译红，
 * 不必等到装配处的函数赋值才发现端口装不下。
 */
export type NewsInterpretationRequestViewFitsPort =
  NewsInterpretationRequestView extends NewsInterpretationPortRequestView ? true : never

/**
 * 触发一次「AI 解读」。结果只回业务联合：`queued` / `already-available` / `in-flight` /
 * `no-judgment` / `insufficient-facts` / `not-eligible` / `not-ready` / `failed`。
 * 连点由服务端单飞兜住，客户端不加防抖门槛。
 */
export async function requestNewsInterpretation(itemId: string): Promise<NewsInterpretationRequestView> {
  try {
    if (!window.platform?.products?.invoke) return { state: 'unreachable', itemId }
    const result = await window.platform.products.invoke(
      PRODUCT_ID,
      MARKET_ANALYSIS_IPC_METHODS.requestNewsInterpretation,
      { itemId }
    ) as NewsInterpretationRequestResult
    if (result === null || typeof result !== 'object' || result.itemId !== itemId || typeof result.state !== 'string') {
      return { state: 'unreachable', itemId }
    }
    return result
  } catch {
    return { state: 'unreachable', itemId }
  }
}

export type NewsInterpretationClient = typeof newsInterpretationClient
