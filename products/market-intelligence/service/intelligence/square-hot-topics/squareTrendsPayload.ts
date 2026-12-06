import {
  squareHotTopicsPolicy,
  type SquareHotTopicRow,
  type SquareHotTopicsFailureReason
} from '../../../contracts/squareHotTopics'

/**
 * 币安广场话题页 → 榜单行：**纯函数**，不碰窗口、不碰网络，所以三条失败方向都能用 fixture 跑红。
 *
 * 取数那边（真浏览器）只负责两件事：把页面的三样东西交过来——标题、正文文本、
 * 以及在页面里从 DOM 抽出来的**原始行数组**（`executeJavaScript` 的返回值，形状不可信）。
 * 判断「这次到底拿到了什么」全部在这里做：挑战页、空榜单、结构变了要分开，绝不折成空列表。
 */

/** 页面快照：真浏览器读完后交过来的三样东西。 */
export type SquarePageSnapshot = Readonly<{
  /** `document.title`。 */
  title: string
  /** `document.body.innerText`（截断到合理长度，只用于识别挑战页）。 */
  bodyText: string
  /** `executeJavaScript` 从 DOM 抄出来的原始数组；形状不可信，可能不是数组。 */
  rows: unknown
  /** 相对链接的基准（源页地址）；给了就把行里的相对地址解析成绝对地址。 */
  baseUrl?: string
}>

export type SquareTrendsRead =
  | Readonly<{ state: 'ok'; rows: SquareHotTopicRow[] }>
  | Readonly<{ state: 'failure'; reason: SquareHotTopicsFailureReason }>

/**
 * WAF 挑战页的判据。
 *
 * 只认页面自己会说的话（标题/正文里的固定提示），不去猜 HTTP 状态：真浏览器拿到的是一份
 * 正常渲染的占位页，状态码在窗口这一层已经不可见了。
 */
const CHALLENGE_MARKERS: readonly RegExp[] = [
  /let'?s confirm you are human/iu,
  /checking your browser before accessing/iu,
  /just a moment\.\.\./iu,
  /verify you are a human/iu
]

export function looksLikeChallengePage(snapshot: Pick<SquarePageSnapshot, 'title' | 'bodyText'>): boolean {
  const text = `${snapshot.title}\n${snapshot.bodyText.slice(0, 4_000)}`
  return CHALLENGE_MARKERS.some((marker) => marker.test(text))
}

/**
 * 页面快照 → 榜单行，或一个具名原因。
 *
 * 顺序即口径：先认挑战页（它连榜单都不存在），再看行数组的形状，再逐行规范化；一行都留不下时
 * 是 `parse-empty`——那是「页面结构变了」，与 `render-timeout`（页面还没渲染出来）不是一件事。
 */
export function classifySquareTrends(snapshot: SquarePageSnapshot): SquareTrendsRead {
  if (looksLikeChallengePage(snapshot)) return { state: 'failure', reason: 'waf-blocked' }
  if (!Array.isArray(snapshot.rows)) return { state: 'failure', reason: 'parse-empty' }
  const rows: SquareHotTopicRow[] = []
  for (const [index, raw] of snapshot.rows.entries()) {
    const row = normalizeRow(raw, index, snapshot.baseUrl)
    if (row) rows.push(row)
    if (rows.length >= squareHotTopicsPolicy.maximumItems) break
  }
  if (rows.length === 0) return { state: 'failure', reason: 'parse-empty' }
  return { state: 'ok', rows }
}

function normalizeRow(raw: unknown, index: number, baseUrl?: string): SquareHotTopicRow | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const topicTag = typeof record.topicTag === 'string' ? record.topicTag.trim() : ''
  const topicUrl = absoluteUrl(typeof record.topicUrl === 'string' ? record.topicUrl.trim() : '', baseUrl)
  // 标签与链接是这一行的身份：缺一个就不算一行（宁可少一条，也不编一条）。
  if (!topicTag.startsWith('#') || topicTag.length <= 1) return undefined
  if (!/^https?:\/\//iu.test(topicUrl)) return undefined
  const rank = Number.isSafeInteger(record.rank) && (record.rank as number) > 0 ? (record.rank as number) : index + 1
  const coinSymbol = typeof record.coinSymbol === 'string' && record.coinSymbol.trim() ? record.coinSymbol.trim() : undefined
  const coinChange = typeof record.coinChange === 'string' && record.coinChange.trim() ? record.coinChange.trim() : undefined
  const discussingCount = normalizeDiscussingCount(record.discussingText ?? record.discussingCount)
  return {
    rank,
    topicTag,
    topicUrl,
    ...(coinSymbol === undefined ? {} : { coinSymbol }),
    ...(coinChange === undefined ? {} : { coinChange }),
    ...(discussingCount === undefined ? {} : { discussingCount })
  }
}

/** 相对地址按基准解析；解析不出来原样返回（下游按「没有身份」丢掉这一行）。 */
function absoluteUrl(href: string, baseUrl?: string): string {
  if (!href || baseUrl === undefined) return href
  try {
    return new URL(href, baseUrl).toString()
  } catch {
    return href
  }
}

/**
 * 讨论数：页面写 `3,866 Discussing`，也接受已经是数字的值。
 *
 * 读不出来就**不出现**这个字段——「这一次页面没给」与「0 条讨论」是两件事，不许折成 0。
 */
export function normalizeDiscussingCount(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined
  if (typeof value !== 'string') return undefined
  const digits = value.replace(/,/gu, '').match(/\d+/u)
  if (!digits) return undefined
  const parsed = Number(digits[0])
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}
