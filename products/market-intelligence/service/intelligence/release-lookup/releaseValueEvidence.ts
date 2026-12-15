/**
 * 「去网上找某一期发布的读数」这件事的**产出契约与校验**（用户 2026-12-07；Chief 2026-12-07 派）。
 *
 * 这条路只在日历该有值却没有值时走最后一级：分析师上网找，找回来交给日历写回。写回侧只认
 * `web_backfill_json` 那一列的四项（值、来源类型、网址、抓取时刻、原文片段），所以这里产出的
 * 就必须是那个形状——**多一项没用，少一项写不进去**。
 *
 * 校验只判数据，不读句子：
 * 1. 值必须非空文本，且**逐字出现在原文片段里**（片段里没有这个数，就等于没出处）；
 * 2. 网址必须能解析成 http(s)，域名非空（由网址派生，不单独传入——两处写同一个域名迟早不一致）；
 * 3. 期次与指标码必须与这次要查的一致（拿别的期次的数顶替，是这条路上最容易犯的错，也最难看出来）；
 * 4. 片段 ≤ 280 字（写回列的上限），抓取时刻必须是 canonical UTC。
 *
 * 校验不过一律回答「不可得」并带闭集理由：**不许空值、不许 0、不许拿上一期顶替**。
 */

/** 可以找的三个测度（与写回列的测度闭集同一套）。 */
export const releaseValueMeasures = ['actual', 'previous', 'consensus'] as const
export type ReleaseValueMeasure = typeof releaseValueMeasures[number]

/** 这次要找什么：国家、指标码、期次、发布日、哪个测度。 */
export type ReleaseValueExpectation = Readonly<{
  country: string
  metricKey: string
  /** 读者看的指标名（用于拼检索词）；缺省时用 `metricKey`。 */
  metricName?: string
  period: string
  /** 发布日（`YYYY-MM-DD`，市场本地日）：检索词与期次核对都用它。 */
  releaseDate: string
  measure: ReleaseValueMeasure
}>

/** 找到的那一条证据：形状与写回列逐项对应。 */
export type ReleaseValueEvidence = Readonly<{
  value: string
  unit?: string
  url: string
  domain: string
  fetchedAt: string
  snippet: string
  /** 出处自证：这一条声明的是哪一期、哪个指标（校验里与 expectation 比）。 */
  period: string
  metricKey: string
}>

/**
 * 拿不到的理由，闭集。每一种都对应**读者下一步能做的事**，所以不许合并成一个「失败」：
 * 找不到就晚点再试；片段里没数说明来源不可信；期次不符是我们查错了地方。
 */
export const releaseValueUnavailableReasons = [
  'not-found',
  'value-missing',
  'snippet-mismatch',
  'period-mismatch',
  'metric-mismatch',
  'url-invalid',
  'fetched-at-invalid',
  'snippet-too-long',
  'conflicting-sources',
  /**
   * 联网检索没开 / 没授权 / 供应商没就绪：这不是「网上没有」，是这个能力此刻不能用。
   *
   * 2026-12-10 起这四个具体档**分开记**（以前全折成 `not-enabled`，真机上「丑牛永远 no-means」
   * 查了半天才定位到是装配没透传 `searchWeb`）：`last_result` 与日志里要能一眼看出是哪一档。
   */
  'not-enabled',
  /** 宿主没把平台的 `searchWeb` 透传进来（装配漏了一行）：产品侧最典型的接线错误。 */
  'host-hook-missing',
  /** 读者把联网检索关掉了。 */
  'search-disabled',
  /** 开着的，但读者还没点过那一次授权。 */
  'not-authorized',
  /** 开也授权了，但检索供应商这一刻没就绪。 */
  'provider-not-ready',
  /** 检索这条路自己出错了（网络、供应商）。与「没找到」分开：一个该重试，一个该等有新内容。 */
  'search-error'
] as const
export type ReleaseValueUnavailableReason = typeof releaseValueUnavailableReasons[number]

export type ReleaseValueLookupResult =
  | Readonly<{ state: 'found'; evidence: ReleaseValueEvidence }>
  | Readonly<{ state: 'unavailable'; reason: ReleaseValueUnavailableReason }>

/** 片段上限：写回列收 280 字，这里也按它裁，短了不补。 */
export const releaseValueSnippetLimit = 280

const canonicalUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u

/** 数字写法归一：全角、千分位、前后空白都不影响「片段里有没有这个数」。 */
function normalizeNumberText(raw: string): string {
  return raw
    .replace(/[，、]/gu, ',')
    .replace(/[－—–]/gu, '-')
    .replace(/\s+/gu, '')
    .toLowerCase()
}

export function domainOfUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    return url.hostname.trim() === '' ? undefined : url.hostname.toLowerCase()
  } catch {
    return undefined
  }
}

export type ReleaseValueValidation =
  | Readonly<{ ok: true; evidence: ReleaseValueEvidence }>
  | Readonly<{ ok: false; reason: ReleaseValueUnavailableReason }>

/**
 * 把「分析师交回来的一条候选」验成证据。任何一项不过就回答不可得——**不退化成空值，也不替它补**。
 */
export function validateReleaseValueEvidence(
  raw: unknown,
  expectation: ReleaseValueExpectation
): ReleaseValueValidation {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'not-found' }
  const record = raw as Record<string, unknown>
  const text = (field: string): string | undefined => {
    const value = record[field]
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
  }

  const value = text('value')
  if (value === undefined) return { ok: false, reason: 'value-missing' }

  const url = text('url')
  const domain = url === undefined ? undefined : domainOfUrl(url)
  if (url === undefined || domain === undefined) return { ok: false, reason: 'url-invalid' }

  const snippet = text('snippet')
  if (snippet === undefined) return { ok: false, reason: 'snippet-mismatch' }
  if (snippet.length > releaseValueSnippetLimit) return { ok: false, reason: 'snippet-too-long' }
  // 片段里必须逐字出现那个数：来源没有这么写，就是我们猜的。
  if (!normalizeNumberText(snippet).includes(normalizeNumberText(value))) {
    return { ok: false, reason: 'snippet-mismatch' }
  }

  const period = text('period')
  if (period === undefined || period !== expectation.period) return { ok: false, reason: 'period-mismatch' }
  const metricKey = text('metricKey')
  if (metricKey === undefined || metricKey !== expectation.metricKey) return { ok: false, reason: 'metric-mismatch' }

  const fetchedAt = text('fetchedAt')
  if (fetchedAt === undefined || !canonicalUtc.test(fetchedAt)) return { ok: false, reason: 'fetched-at-invalid' }

  const unit = text('unit')
  return {
    ok: true,
    evidence: Object.freeze({
      value, ...(unit === undefined ? {} : { unit }), url, domain, fetchedAt, snippet, period, metricKey
    })
  }
}
