import { squareHotTopicsPolicy, type SquareHotTopicRow } from '../../../contracts/squareHotTopics'
import type { SquareHotTopicsLatest } from './squareHotTopicsStore'

/**
 * 热门话题的只读能力（给分析 agent 用）。
 *
 * **工具不许触发抓取**（架构师 2026-12-06 定）：只读的语义是不改状态，开浏览器是外部动作；
 * agent 每问一次就抓一次会把 30 分钟节流废掉，而且一次 10–20 秒会把工具超时变成常态。
 * 所以它只读**已经落库的那一版**，并把 `capturedAt` / `stale` 一起交出去——
 * 否则模型会把 40 分钟前的榜当成实时行情。
 */
export const squareHotTopicsTool = Object.freeze({
  id: 'get_square_hot_topics',
  readOnly: true,
  requiresTemporalBoundary: false,
  handlerId: 'market-intelligence.get-square-hot-topics'
})

/** 从没抓到过（或库里清空了）：这是「没有」，不是「这一次失败」——码单独一个，别混进采集的六个。 */
export const SQUARE_HOT_TOPICS_NOT_CAPTURED = 'square-hot-topics-not-captured'

export type SquareHotTopicsToolResult = Readonly<{
  capturedAt: string
  /** 距上一次成功已超过沿用上限（90 分钟）：模型据此判断「这是旧的」，不许当实时。 */
  stale: boolean
  rows: readonly SquareHotTopicRow[]
}>

/**
 * 产品装配处的**晚绑定**读口：库由模块组装时打开，工具在它之前注册（与「卡片读口」同一个理由）。
 * 没绑上就是 `undefined`：工具按「从没抓到过」报具名码，不返回空数组。
 */
let boundReader: ((now: string) => SquareHotTopicsLatest | undefined) | undefined

export function setSquareHotTopicsReader(reader: ((now: string) => SquareHotTopicsLatest | undefined) | undefined): void {
  boundReader = reader
}

export function createSquareHotTopicsToolHandler(deps: Readonly<{
  readLatest: (now: string) => SquareHotTopicsLatest | undefined
  now: () => string
}>) {
  return async (): Promise<SquareHotTopicsToolResult> => {
    const latest = deps.readLatest(deps.now())
    // 库里没有：**抛**，不返回空数组——平台的 MCP 投影会把抛出的码变成 `isError: true`，
    // 而空数组会被读成「今天没有热门话题」，那是把「没抓到」画成「确实没有」。
    if (latest === undefined) {
      throw Object.assign(new Error(SQUARE_HOT_TOPICS_NOT_CAPTURED), { code: SQUARE_HOT_TOPICS_NOT_CAPTURED })
    }
    return {
      capturedAt: latest.capture.capturedAt,
      stale: latest.stale,
      rows: latest.capture.items
    }
  }
}

/** 工具描述里必须写清的边界（架构师要求）：粒度与最大滞后。 */
/** 装配处注册用的现成 handler：读晚绑定的那份库。 */
export async function handleGetSquareHotTopics(): Promise<SquareHotTopicsToolResult> {
  return createSquareHotTopicsToolHandler({
    readLatest: (now) => boundReader?.(now),
    now: () => new Date().toISOString()
  })()
}

export const squareHotTopicsToolDescription =
  '读取币安广场「热门话题」榜单（排名、话题标签、币种、涨跌、讨论数）。'
  + `限制：采集粒度是 ${squareHotTopicsPolicy.cadenceMs / 60_000} 分钟一次，最多滞后一个周期；`
  + `返回的 capturedAt 是这一次成功抓到的时间，stale 为真表示已超过 ${squareHotTopicsPolicy.staleAfterMs / 60_000} 分钟；`
  + '库里没有时返回错误码而不是空列表；它不是实时行情，也不能据此判断盘中变化。只读，不触发采集。'
