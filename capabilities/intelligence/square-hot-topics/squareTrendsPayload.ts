import {
  squareHotTopicsPolicy,
  type SquareHotTopicRow,
  type SquareHotTopicsFailureReason
} from '../contracts/squareHotTopics'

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
  /** `detail` 是**判据**：同一族里到底卡在哪一步，没有它下次只能猜。 */
  | Readonly<{ state: 'failure'; reason: SquareHotTopicsFailureReason; detail?: string }>

/**
 * WAF 挑战页的判据。
 *
 * 只认页面自己会说的话（标题/正文里的固定提示），不去猜 HTTP 状态：真浏览器拿到的是一份
 * 正常渲染的占位页，状态码在窗口这一层已经不可见了。
 */
const CHALLENGE_MARKERS: readonly RegExp[] = [
  // 英文站
  /let'?s confirm you are human/iu,
  /checking your browser before accessing/iu,
  /just a moment\.\.\./iu,
  /verify you are a human/iu,
  /complete the security check/iu,
  // 中文站（2026-12-06：只认英文会把中文挑战页误判成 render-timeout，两个原因塌成一个码）
  /请完成安全验证/u,
  /正在验证/u,
  /确认您是否真人/u,
  /人机验证/u,
  // AWS WAF 的脚本会把自己的 cookie 名写进页面
  /awsWafCookie/u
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
/**
 * 页面上的一行原始素材（脚本交回来的东西）：**这一行自己的文本**，不是整张列表的。
 *
 * 2026-12-06 事故：脚本里用 `closest('li,article,div')` 找到的是整张列表容器，于是每一行都
 * 读到了第一行的 `838 Discussing` 与 `BTC`。所以「取哪一段文本」必须在**行**这一级完成，
 * 规范化只认这一行自己的材料。
 */
export type SquareRawRow = Readonly<{
  /** 话题链接的绝对地址（身份）。 */
  href: string
  /** 链接自己的文本（兜底取话题名用）。 */
  anchorText: string
  /** **这一行卡片**的文本（讨论数从这里取；币种/涨跌优先用下面的结构化字段）。 */
  rowText: string
  /**
   * 取值脚本从 DOM 结构里直接读到的币种对（行 wrapper 里「一个 div 下两个
   * data-bn-type="text" 子 div」且第二个形如 `±x.xx%`）。没有就不出现。
   *
   * 2026-12-07 实测：币种不是每行都有、也不是第一行固定有；它不在话题链接自身里，
   * 在链接的兄弟节点，所以不能靠整行文本猜——元素结构更稳定。
   */
  coinSymbol?: string
  coinChange?: string
}>

/** 行文本里「币种 + 涨跌」的成对形状：`BTC -0.99%`。没有涨跌的行不算有币种。 */
const COIN_CHANGE = /\b(BTC|ETH|SOL|BNB|XRP|DOGE|ADA|AVAX|LINK|TON|TRX|SUI)\b\s*([+-]?\d+(?:\.\d+)?%)/iu
/**
 * 热度读数的写法：英文站 `838 Discussing`、旧中文站 `958 人讨论中`、2026-12-24 现行中文站
 * `990,412 次浏览`。
 *
 * 只认一种会让那一站的十行**恒缺读数**——而「缺」与「没有」是两件事，不能靠猜。
 * 字段名沿用 `discussingCount`（下游按「页面的热度读数」消费）。
 */
const DISCUSSING = /([\d,]+)\s*(?:Discussing|人讨论中|次浏览)/iu

export function classifySquareTrends(snapshot: SquarePageSnapshot): SquareTrendsRead {
  if (looksLikeChallengePage(snapshot)) return { state: 'failure', reason: 'waf-blocked' }
  if (!Array.isArray(snapshot.rows)) return { state: 'failure', reason: 'parse-empty', detail: 'extract-failed' }
  const rows: SquareHotTopicRow[] = []
  for (const [index, raw] of snapshot.rows.entries()) {
    const row = normalizeRow(raw, index, snapshot.baseUrl)
    if (row) rows.push(row)
    if (rows.length >= squareHotTopicsPolicy.maximumItems) break
  }
  if (rows.length === 0) return { state: 'failure', reason: 'parse-empty', detail: 'no-rows' }
  return { state: 'ok', rows }
}

function normalizeRow(raw: unknown, index: number, baseUrl?: string): SquareHotTopicRow | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const topicUrl = absoluteUrl(typeof record.href === 'string' ? record.href.trim() : '', baseUrl)
  // 话题名从**链接自己的地址**取（slug）：页面把话题名与读数粘在同一个节点里，
  // 直接读整行文本会把 `3,866` 或 `BTC-838` 粘到名字后面（真库事故里的那十个键）。
  const topicTag = tagFromUrl(topicUrl) ?? tagFromText(typeof record.anchorText === 'string' ? record.anchorText : '')
  if (topicTag === undefined || !/^https?:\/\//iu.test(topicUrl)) return undefined
  const rowText = typeof record.rowText === 'string' ? record.rowText : ''
  // 下面两项**只从这一行自己取**：缺就缺席，绝不借第一行的值。
  // 币种/涨跌优先用取值脚本从 DOM 结构读到的显式字段；没有才退回这一行的文本
  // （文本里的币种对允许跨行，COIN_CHANGE 的 \s* 会跨过换行）。
  const explicitSymbol = typeof record.coinSymbol === 'string' ? record.coinSymbol.trim().toUpperCase() : ''
  const explicitChange = typeof record.coinChange === 'string' ? record.coinChange.trim() : ''
  const explicitCoin = /^[A-Z]{2,10}$/.test(explicitSymbol) && /^[+-]?\d+(?:\.\d+)?%$/.test(explicitChange)
    ? { symbol: explicitSymbol, change: explicitChange }
    : undefined
  const textCoin = rowText.match(COIN_CHANGE)
  const coin = explicitCoin ?? (textCoin ? { symbol: textCoin[1]!.toUpperCase(), change: textCoin[2]! } : undefined)
  const discussing = rowText.match(DISCUSSING)
  const rank = Number.isSafeInteger(record.rank) && (record.rank as number) > 0 ? (record.rank as number) : index + 1
  return {
    rank,
    topicTag,
    topicUrl,
    ...(coin ? { coinSymbol: coin.symbol, coinChange: coin.change } : {}),
    ...(discussing ? { discussingCount: parseCount(discussing[1]!) } : {})
  }
}

/** 从话题链接的 slug 还原话题名（`/hashtag/Xxx` → `#Xxx`）。 */
function tagFromUrl(topicUrl: string): string | undefined {
  try {
    const url = new URL(topicUrl)
    // 只认话题链接：`/hashtag/<slug>`。别的地址即使有 slug 也不是一行话题（身份不能靠猜）。
    if (!url.pathname.includes('/hashtag/')) return undefined
    const slug = url.pathname.split('/').filter(Boolean).at(-1)
    if (slug === undefined || slug.length === 0) return undefined
    return `#${decodeURIComponent(slug)}`
  } catch {
    return undefined
  }
}

/** 兜底：链接文本里的 `#...`，把粘在尾巴上的数字/分隔符剥掉。 */
function tagFromText(anchorText: string): string | undefined {
  const matched = anchorText.trim().match(/#[^\s#]+/u)
  if (!matched) return undefined
  const trimmed = matched[0].replace(/[-_,]?\d[\d,]*$/u, '')
  return trimmed.length > 1 ? trimmed : undefined
}

function parseCount(value: string): number | undefined {
  const parsed = Number(value.replace(/,/gu, ''))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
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
 * 热度读数：页面写 `3,866 Discussing` / `958 人讨论中` / `990,412 次浏览`，也接受已经是数字的值。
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
