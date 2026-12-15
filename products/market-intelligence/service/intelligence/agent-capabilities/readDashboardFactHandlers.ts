import { currentReaderTimeZone } from '../intelligenceModule'
import { isValidTimeZone } from '../public-query/sentimentOptionsCardPolicy'
import { canonicalAsOfOf } from './readAsOfNormalization'
import type { ReadHandlerDeps } from './readHandlerContracts'

/**
 * 六个「读者在面板上看得见的事实」的只读出口（2026-12-04 从 `internal-view` 放出来）。
 *
 * 为什么放出来：用户要「看板的所有能力都给 chief」，而这六条正是资金面 / 情绪 / 持仓那几块
 * 卡片上的数字。`internal-view` 当初防的是把**渲染碎数据**当能力；这六条不是碎数据。
 *
 * 三条口径（照架构师契约）：
 * 1. 数据只走 `publicQueryService`——和面板读的是同一个方法，不重算；
 * 2. **四态原样透出**（available / stale / unavailable / source-disabled + 原因码），
 *    绝不折成空数组；
 * 3. 失败带名：`asOf` 缺 → `invalid-input`；查询抛错 → 原错误码或 `query-failed`。
 *
 * **同源验证状态（2026-12-05）**：
 * - `get_capital_conditions_snapshot` 已做真对照：同一 asOf 下工具返回与
 *   `etf-current-state.sqlite`（只读打开）逐位相同（windowEnd / verifiedAt / BTC 首末行 / ETH 末两行）。
 * - `get_fear_greed_snapshot` **未取到第二个读数**：读路径只在运行进程的内存里（pipeline.listMetricEvents），
 *   库里没有独立来源。补验方法见 `dashboardFactCapabilities.ts` 该条目上方注释。
 */

type PublicQuery = ReadHandlerDeps['intelligenceModule']['publicQueryService']

function requireAsOf(input: unknown): Record<string, unknown> {
  const parsed = (input ?? {}) as { asOf?: unknown }
  // 传进来的写法可以是 `+08:00`，读口只认 UTC 毫秒形式：在这里换一次，别让格式问题变成「读不到」。
  const asOf = canonicalAsOfOf(parsed)
  if (asOf === undefined) {
    throw Object.assign(new Error('as-of-required'), { code: 'invalid-input' })
  }
  return { ...parsed, asOf }
}

async function readWithAsOf<T>(input: unknown, read: (parsed: Record<string, unknown>) => Promise<T>): Promise<T> {
  const parsed = requireAsOf(input)
  try {
    return await read(parsed)
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
      code: (error as { code?: unknown } | null)?.code ?? 'query-failed'
    })
  }
}

export async function handleGetCapitalConditionsSnapshot(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return readWithAsOf(input, (parsed) =>
    deps.intelligenceModule.publicQueryService.queryCapitalConditionsSnapshot(
      parsed as Parameters<PublicQuery['queryCapitalConditionsSnapshot']>[0]
    ))
}

export async function handleGetFearGreedSnapshot(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return readWithAsOf(input, (parsed) =>
    deps.intelligenceModule.publicQueryService.queryFearGreedSnapshot(
      parsed as Parameters<PublicQuery['queryFearGreedSnapshot']>[0]
    ))
}

export async function handleGetFundingRateHistory(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return readWithAsOf(input, (parsed) =>
    deps.intelligenceModule.publicQueryService.queryFundingRateHistory(
      parsed as Parameters<PublicQuery['queryFundingRateHistory']>[0]
    ))
}

export async function handleGetOpenInterestHistory(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return readWithAsOf(input, (parsed) =>
    deps.intelligenceModule.publicQueryService.queryOpenInterestHistory(
      parsed as Parameters<PublicQuery['queryOpenInterestHistory']>[0]
    ))
}

export async function handleGetMarketDivergence(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return readWithAsOf(input, (parsed) =>
    deps.intelligenceModule.publicQueryService.queryMarketDivergence(
      parsed as Parameters<PublicQuery['queryMarketDivergence']>[0]
    ))
}

/**
 * 情绪与期权合并卡：`timeZone` 可省略。
 *
 * 缺省值走**观潮自己的时区设置**（`currentReaderTimeZone()` → `shellTimeZone()`，和看板同一个出口），
 * 不读系统/环境——否则同一个概念会有两个答案（看板按设置、工具按进程）。
 * 返回里带 `timeZoneUsed`，让调用方看得见这次用的是哪个口径，而不是猜。
 */
export async function handleGetSentimentOptionsCard(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  const parsed = requireAsOf(input)
  const requested = (input as { timeZone?: unknown } | null)?.timeZone
  if (requested !== undefined && (typeof requested !== 'string' || requested.trim() === '')) {
    throw Object.assign(new Error('timezone-invalid'), { code: 'invalid-input' })
  }
  const timeZone = typeof requested === 'string' ? requested.trim() : currentReaderTimeZone()
  if (!isValidTimeZone(timeZone)) {
    throw Object.assign(new Error('timezone-invalid'), { code: 'invalid-input' })
  }
  const result = await readWithAsOf({ ...parsed, timeZone }, (withZone) =>
    deps.intelligenceModule.publicQueryService.querySentimentOptionsCard(
      withZone as Parameters<PublicQuery['querySentimentOptionsCard']>[0]
    ))
  return result !== null && typeof result === 'object' && !Array.isArray(result)
    ? { ...(result as Record<string, unknown>), timeZoneUsed: timeZone }
    : { timeZoneUsed: timeZone }
}
