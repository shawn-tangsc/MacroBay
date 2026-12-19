/**
 * The brief's reading shapes: the fact rows, the news and macro items, and the next-event entries.
 *
 * Split out of `contracts/dailyBriefing.ts` so the reading vocabulary can change without dragging
 * the document or the conclusion shapes into the same diff.
 */
import type { DailyBriefingLocale } from '../dailyBriefingLocale'
export type { DailyBriefingLocale }
export type DailyBriefLedePattern = 'event-shock' | 'surprise-gap' | 'tension' | 'structure' | 'setup' | 'outlier' | 'falsification'
/**
 * 支持的文档 schema 与 policy 版本：**闭集只在这里定义一次**，类型也从它派生。
 *
 * 客户端守卫（`desktop/shared/ipc/dailyBriefingDocument.ts`）按这份集合判断「这份文档能不能读」。
 * 以前守卫里是一串硬编码的 `!==`（19 个并列），schema 20 落库后它没跟着扩，整份文档被拒、
 * 界面显示「读取失败」（用户 2026-11-30 真机）。升版本时改 `policies.ts` 的当前值 + 在这里加一项；
 * 「当前值必须在集合里」有用例钉住（`dailyBriefingDocument.test.ts`）。
 */
export const dailyBriefingDocumentSchemas = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const)
export const dailyBriefingPolicyVersions = Object.freeze(['daily-briefing.v1', 'daily-briefing.v2', 'daily-briefing.v3', 'daily-briefing.v4', 'daily-briefing.v5', 'daily-briefing.v6', 'daily-briefing.v7', 'daily-briefing.v8', 'daily-briefing.v9', 'daily-briefing.v10', 'daily-briefing.v11', 'daily-briefing.v12', 'daily-briefing.v13', 'daily-briefing.v14', 'daily-briefing.v15', 'daily-briefing.v16', 'daily-briefing.v17', 'daily-briefing.v18', 'daily-briefing.v19', 'daily-briefing.v20', 'daily-briefing.v21', 'daily-briefing.v22', 'daily-briefing.v23', 'daily-briefing.v24', 'daily-briefing.v25', 'daily-briefing.v26', 'daily-briefing.v27', 'daily-briefing.v28'] as const)

export type DailyBriefingDocumentSchemaVersion = (typeof dailyBriefingDocumentSchemas)[number]
export type DailyBriefingPolicyVersion = (typeof dailyBriefingPolicyVersions)[number]

export type DailyBriefingReadingId = 'fear-greed' | 'funding' | 'capital' | 'calendar'
export type DailyBriefingReadingState = 'available' | 'stale' | 'unavailable' | 'source-disabled'

/** Visibility tier. The agent ranks; a deterministic floor is unioned into `must` by the builder. */
export type FactImportanceTier = 'must' | 'support' | 'reference'
export type FactImportanceSource = 'rule' | 'agent'
export type FactImportanceReason =
  | 'reading'
  | 'largest-move'
  | 'gap'
  | 'high-impact-release'
  | 'nearest-event'
  | 'counter-evidence'
  | 'context'
  | 'agent'
  /** 这一行进了近 20 个采样日的极值（≥95% / ≤5%），按规则升 must（用户 2026-11-30）。 */
  | 'extreme'

export type FactImportance = Readonly<{
  tier: FactImportanceTier
  source: FactImportanceSource
  reasonCode: FactImportanceReason
  reasonText?: string
}>

/**
 * Deterministic materiality of one data fact.
 *
 * The rule layer decides whether a fact is allowed to appear at all: a leverage or policy-path line
 * below its threshold can never be shown, however the model ranks it. The reader's rule is
 * "no material change, no line", so an immaterial row keeps a hidden baseline instead of appearing
 * because a value exists. `reasonCode` is stable data, never prose.
 */
export type BriefingMaterialityCode =
  | 'largest-move'
  | 'gap'
  | 'index-move'
  | 'fx-move'
  | 'gold-move'
  | 'yield-move'
  | 'stablecoin-shift'
  | 'etf-flow'
  | 'funding-extreme'
  | 'funding-flip'
  | 'sentiment-extreme'
  | 'open-interest-shift'
  | 'policy-probability-shift'
  | 'policy-meeting-imminent'
  | 'policy-path-change'
  | 'no-material-change'

export type BriefingMateriality = Readonly<{
  material: boolean
  reasonCode: BriefingMaterialityCode
}>

/** Editorial visibility of a data fact. Absent on editions built before the field existed: shown. */
export type BriefingDataVisibility = 'shown' | 'hidden'

/**
 * How a row's comparison is anchored in time.
 *
 * A daily brief is generated every morning, but its rows do not all publish on that clock:
 *
 * - `24h` — a 24/7 market (crypto, stablecoins, funding, open interest). The baseline is the point
 *   nearest `asOf - 24h`, so Saturday is compared with Friday, not with "yesterday".
 * - `trading-day` — a US session close (ETF flows, the dollar, gold, the ten-year). The baseline is
 *   the last close of the previous session, reached by walking back over weekends and market
 *   holidays. A day without a close is not a stale reading: the newest close is simply the newest.
 * - `publication-day` — a released value (fear-and-greed, a calendar release). The baseline is the
 *   previous publication, whatever day it landed on; the real interval is carried in `baselineAt`.
 *
 * `baselineAt` is the instant of the value compared against. Without it the window is known but the
 * anchor is not, and a reader must not be told a "1d" move that was measured over an unknown span.
 */
export type BriefingRowCadence = '24h' | 'trading-day' | 'publication-day'

/**
 * The expected publication windows a row is allowed before its absence becomes a gap.
 *
 * These are tolerances for lateness, not rules for weekends: a `trading-day` row is never stale
 * because the market is shut, only because sessions that should have printed are missing.
 */
export const briefingCadencePolicy = Object.freeze({
  /** A 24/7 feed may lag this long and still answer a rolling-24h comparison. */
  rolling24hMaxLagMs: 6 * 60 * 60 * 1_000,
  /** Sessions a `trading-day` row may miss before its value is a gap rather than the newest close. */
  tradingDayMaxMissingSessions: 2
})

/**
 * `pp` 是「百分点」，与收益率是两种单位：通胀补偿是分解项（10Y = 实际 + 通胀补偿），印成
 * `2.13%` 会让读者以为它也是一个利率。三个单位各印各的，不在渲染层换。
 */
export type BriefingValueFormat = 'score' | 'percent' | 'usd' | 'flow-usd' | 'yield' | 'pp' | 'level'
/** `points` is a fear-and-greed index move, which is a score change rather than a percentage. */
export type BriefingChangeUnit = 'pp' | 'percent' | 'bp' | 'usd' | 'points'
/**
 * The comparison window of a data row. `24h` is a rolling 24/7 window, `1d` the source's own
 * day-over-day figure, `trading-day` one session's close, `publication-day` the span since the
 * previous release.
 */
export type BriefingWindow = 'latest' | '24h' | '1d' | '7d' | '30d' | 'daily' | 'trading-day' | 'publication-day'

/**
 * One comparison window of a data row.
 *
 * `change` is the row's headline comparison; `auxiliaryChanges` carries the longer or alternate
 * windows (stablecoin 7d/30d, the 1d dollar amount beside its percentage). A change is never
 * inferred from the level: when the edition has no earlier observation the row says
 * `changeReason: 'no-baseline'` instead of reporting a zero move.
 */
/**
 * 近 20 个采样日的分位排名（用户 2026-11-30）：样本单位跟着这一行自己的观测日走。
 *
 * 只有 `samples >= 20` 时这个字段才存在；样本不够或没有序列时**字段缺席**——不是空对象、不是 0，
 * 也不是空串。缺字段时版面上什么都不出现（界面上「有分位但没到极值」与「这行不参与分位」长得一样，
 * 这是刻意的：把「序列停了」写成「还没采够」是我们一直在防的那件事）。
 */
export type BriefingRowPercentile = Readonly<{
  /** 24/7 资产按 UTC 日取样，利率与 ETF 按交易日取样——单位由读口带进来，文档不推断。 */
  unit: 'utc-day' | 'trading-day'
  samples: number
  /** 0–100 的整数：最新一笔严格低于的样本占比。 */
  value: number
  from: string
  to: string
}>

/** 极值标记：只在 ≥95（`high`）或 ≤5（`low`）时出现；其余行没有这个字段。 */
export type BriefingRowExtreme = 'high' | 'low'

export type BriefingRowChange = Readonly<{
  value: number
  unit: BriefingChangeUnit
  window: BriefingWindow
}>

/**
 * One point of a card's stored series: the instant the value belongs to, and the value itself.
 *
 * Open interest keeps the notional amount, not a percentage, because the card's number is the amount's
 * change and the line is drawn from the amounts it moved between.
 */
export type BriefingSeriesPoint = Readonly<{ at: string; value: number }>

/**
 * One point of a price curve: a zero-anchored return, never a price.
 *
 * A price line on this card would only ever go up; `returnPercent` says what the window did.
 */
export type BriefingCurvePoint = Readonly<{ at: string; returnPercent: number }>

/**
 * One drawable stretch of a curve.
 *
 * Rebased and thinned at build time, and split wherever the source had no reading, so a gap in the
 * data is a gap in the drawing instead of a straight line through minutes nobody measured.
 */
export type BriefingCurveSegment = readonly BriefingCurvePoint[]

/**
 * Why a card has no curve to draw.
 *
 * These are four different facts and stay four: `no-snapshot` the market read carried no curve at
 * all, `no-anchor` no point in the window with a value (so there is nothing to be zero against),
 * `too-few-points` fewer than two drawable points, `window-too-long` the edition's window is longer
 * than the 24-hour curve can honestly cover.
 */
export type BriefingCurveReason = 'no-snapshot' | 'no-anchor' | 'too-few-points' | 'window-too-long'

/**
 * How far the reading travelled inside the edition's window.
 *
 * `percent = (high − low) / anchor × 100`, where `anchor` is the window-start close the curve is also
 * divided by — never a bar's open, never the current price. One window, one zero point: otherwise the
 * amplitude drifts with the day and the same data computes two different numbers.
 */
export type BriefingAmplitude = Readonly<{ percent: number; high: number; low: number; anchor: number }>

/**
 * Why a row states no amplitude.
 *
 * `partial-bars`: the window's bars are not all there, so the real high or low may be missing and the
 * number would understate the day. `no-anchor`: no window-start close to divide by. Both are stated
 * instead of a number with a caveat nobody reads.
 */
export type BriefingAmplitudeReason = 'partial-bars' | 'no-anchor'

export type BriefingMarketRow = Readonly<{
  id: 'btc' | 'eth' | 'index' | 'dxy' | 'gold' | 'us10y' | 'us10y-real' | 'breakeven'
  labelKey: string
  importance: FactImportance
  /** Deterministic verdict; absent on editions built before v19. */
  materiality?: BriefingMateriality
  /** Editorial visibility; absent means shown, for older editions. */
  visibility?: BriefingDataVisibility
  visibilityReason?: string
  state: DailyBriefingReadingState
  value: Readonly<{ number: number; format: BriefingValueFormat }> | null
  change: BriefingRowChange | null
  /** Longer comparison windows shown behind the headline change; never invented when absent. */
  auxiliaryChanges?: readonly BriefingRowChange[]
  changeReason?: 'no-baseline' | 'insufficient-window'
  window: BriefingWindow
  /** The comparison cadence; absent on editions built before schema 9. */
  cadence?: BriefingRowCadence
  /** The instant of the value `change` was measured against; absent when only the window is known. */
  baselineAt?: string
  /** 近 20 个采样日的分位（用户 2026-11-30）：样本不够或没有序列时没有这个字段。 */
  percentile?: BriefingRowPercentile
  /** 极值标记：≥95 高位、≤5 低位；不极值时没有这个字段。 */
  extreme?: BriefingRowExtreme
  /**
   * 10Y 减 2Y 的期限利差，整数 bp（用户 2026-11-28）：**这一天两条腿都有收盘时才有**。
   *
   * 只挂在 `us10y` 那一行上，印在名称后面做小字。数值直接取利率契约自己的价差序列
   * （`macroRatesSnapshotPublicPolicy.spreads`），文档侧不许自己再减一次——版面上并排的数
   * 必须自洽可互减，自己口算出来的数会和读者一减就对不上。
   */
  spreadTo2yBp?: number
  observedAt: string | null
  reason?: 'not-collected' | 'query-failed' | 'stale-fallback' | 'coverage-incomplete'
  /**
   * Which reading a stale row carries, never presented as today's: `snapshot` a frozen metric older
   * than the floor, `curve` the 24h curve's last point, `last-close` the newest bar, `series-return`
   * /`series-level` a daily series' move or level, `published` the official stamp for the session.
   */
  valueBasis?: 'snapshot' | 'curve' | 'last-close' | 'series-return' | 'series-level' | 'published'
  /**
   * The card's window return curve, split at every missing reading and already rebased to its own
   * first point. Absent on editions built before schema 10, and on any edition with nothing to draw.
   */
  curve?: readonly BriefingCurveSegment[]
  /** Stated only when `curve` is absent, so "no line" always has a reason the reader can be told. */
  curveReason?: BriefingCurveReason
  /**
   * The window's travel, on the three readings that have continuous bars. Absent on editions built
   * before schema 11, on rows without a continuous series, and when the window's bars are incomplete.
   */
  amplitude?: BriefingAmplitude
  /**
   * The close this row's window ended on, so the card can print a level and not only a percentage.
   *
   * A percentage alone leaves the reader without a base: `+0.9%` of what? Absent on editions built before
   * schema 12, and whenever the read carried no closed bar at the cutoff — the card then shows its reason
   * rather than a zero.
   */
  close?: Readonly<{ value: number; at: string }>
  /**
   * Which leg answered the index row: the licensed index or the tokenised proxy.
   *
   * Written down so a stored edition can say what its number was about — a proxy's move is not the index's,
   * and a reader comparing it against the dollar or gold would be comparing different instruments.
   */
  indexSource?: 'real' | 'proxy'
  /** Stated only when `amplitude` is absent, same rule as `curveReason`. */
  amplitudeReason?: BriefingAmplitudeReason
  /** The window's own bar count against what it should hold, when an amplitude was withheld for it. */
  amplitudeCoverage?: Readonly<{ count: number; expectedCount: number }>
}>

export type BriefingPulseRow = Readonly<{
  id: 'fear-greed' | 'funding-btc' | 'funding-eth' | 'stablecoin' | 'etf-btc' | 'etf-eth'
  group: 'funds' | 'sentiment'
  labelKey: string
  importance: FactImportance
  /** Deterministic verdict; absent on editions built before v19. */
  materiality?: BriefingMateriality
  /** Editorial visibility; absent means shown, for older editions. */
  visibility?: BriefingDataVisibility
  visibilityReason?: string
  state: DailyBriefingReadingState
  value: Readonly<{ number: number; format: BriefingValueFormat }> | null
  change: BriefingRowChange | null
  /** Longer comparison windows shown behind the headline change; never invented when absent. */
  auxiliaryChanges?: readonly BriefingRowChange[]
  changeReason?: 'no-baseline' | 'insufficient-window'
  window: BriefingWindow
  /** The comparison cadence; absent on editions built before schema 9. */
  cadence?: BriefingRowCadence
  /** The instant of the value `change` was measured against; absent when only the window is known. */
  baselineAt?: string
  /** 近 20 个采样日的分位（用户 2026-11-30）：样本不够或没有序列时没有这个字段。 */
  percentile?: BriefingRowPercentile
  /** 极值标记：≥95 高位、≤5 低位；不极值时没有这个字段。 */
  extreme?: BriefingRowExtreme
  /**
   * 10Y 减 2Y 的期限利差，整数 bp（用户 2026-11-28）：**这一天两条腿都有收盘时才有**。
   *
   * 只挂在 `us10y` 那一行上，印在名称后面做小字。数值直接取利率契约自己的价差序列
   * （`macroRatesSnapshotPublicPolicy.spreads`），文档侧不许自己再减一次——版面上并排的数
   * 必须自洽可互减，自己口算出来的数会和读者一减就对不上。
   */
  spreadTo2yBp?: number
  observedAt: string | null
  reason?: 'not-collected' | 'query-failed' | 'capital-gate' | 'etf-unavailable'
}>

export type BriefingNewsPolarity = 'bullish' | 'bearish' | 'neutral' | 'mixed'

export type BriefingNewsItem = Readonly<{
  itemId: string
  title: string
  translatedTitle?: string
  sourceName: string
  publishedAt: string
  polarity: BriefingNewsPolarity
  /** 2026-12-13 起评分链停写 strength：新档缺席；旧档照旧有值，消费方缺席时不据此排除。 */
  strength?: number
  /** 置信 0–100；**可缺席**（2026-12-08 四问链路不问置信）：缺席＝不可得，不是 0 分。 */
  confidence?: number
  symbols: readonly ('BTC' | 'ETH')[]
  why?: string
  /** AI visibility decision; absent means shown for older editions. */
  visibility?: 'shown' | 'hidden'
  visibilityReason?: string
}>

/**
 * The headline to draw for one edition. A translated title is used only when it belongs to that
 * edition's language; an English edition falls back to the source (English) title rather than print
 * Chinese. This is a display fallback for documents written before the language gate — it never
 * infers a source language, never drops an item, and never affects a Chinese edition.
 */
export function editionNewsTitle(item: Readonly<{ title: string; translatedTitle?: string }>, editionLocale: DailyBriefingLocale): string {
  const translated = item.translatedTitle
  if (!translated) return item.title
  if (editionLocale === 'en-US' && /[\u3400-\u9fff]/.test(translated)) return item.title
  return translated
}

/**
 * 这一行标题是**原文**吗（本期语言没有译文，只能印来源语言）。
 *
 * 读者规则（2026-11-09）：不许静默印英文——中文版没有译文时，要写明"这是原文"。
 * 判定是事实：本期语言是中文、没有本期语言的译文、标题里也没有汉字；英文版反过来同理。
 * 不在渲染时翻译，也不把别的语言的译文塞进来。
 */
export function editionNewsTitleIsOriginal(
  item: Readonly<{ title: string; translatedTitle?: string }>,
  editionLocale: DailyBriefingLocale
): boolean {
  const title = editionNewsTitle(item, editionLocale)
  if (editionLocale === 'zh-CN') return !/[\u3400-\u9fff]/.test(title)
  return /[\u3400-\u9fff]/.test(title)
}

export type BriefingMacroItem = Readonly<{
  eventKey: string
  title: string
  titleKey?: string
  scheduledAt: string
  /** 来源给的重要性；**可缺省**＝「来源没提供」（用户 2026-11-14），不许用 medium 顶。 */
  importance?: 'high' | 'medium' | 'low'
  countryCode?: string
  countryName?: string
  actual?: string
  previous?: string
  consensus?: string
  /**
   * The event's own lifecycle, carried from the calendar (`02` `A0.12`, schema 14).
   *
   * `cancelled` means the release was called off: the row is real schedule news, so the card draws
   * it and marks it, but no value will ever arrive — it must not read as "we failed to get one",
   * and it must not enter the analysis snapshot. Absent on documents written before schema 14; the
   * renderers treat absence as "not cancelled", never as a fourth state.
   */
  lifecycleState?: 'scheduled' | 'released' | 'cancelled'
  /**
   * 官方只公布了日期、没有公布时刻（`MI-1-R39` §4，schema 16）。
   *
   * 这一对字段出现时，`scheduledAt` **只是内部排序/分栏用的日期位**，任何界面都不许把它印成
   * 时刻：正文只画 `releaseDate` + 「发布时间未公布」（与日历详情同一个词）。惯例推算出来的时刻
   * 不是来源公布的时刻，把它当发布时间印出来正是这条缺陷。
   *
   * 老文档没有这两个字段 = `scheduledAt` 就是来源公布的时刻，照旧显示。
   */
  releaseTimeNotPublished?: true
  /** 与 `releaseTimeNotPublished` 成对：来源公布的**日期**（`YYYY-MM-DD`，不是瞬时）。 */
  releaseDate?: string
  /**
   * 这个实际值是从哪儿来的（`02` v2.128）：日历源就是 `calendar`，联网取到的是 `web`。
   * 只用于在值后面标「（网页）」——**来源标注不是可信度话术**，四个禁用词照旧命中 0。
   * 老文档没有这个字段 = 全部来自日历，渲染不补任何后缀。
   */
  valueSource?: 'calendar' | 'web'
  surprise: Readonly<{
    direction: 'beat' | 'miss' | 'inline' | 'consensus-unavailable'
    value?: number
    unit?: 'pp' | 'relative-percent'
    reason?: string
  }>
  why?: string
  /** AI visibility decision; absent means shown for older editions. */
  visibility?: 'shown' | 'hidden'
  visibilityReason?: string
}>

/**
 * 一个新闻来源今天的状态（`02` v2.167，schema 15）。
 *
 * 右列「数据缺口与限制」只读冻结的日报文档，所以来源的状态必须**写进文档**才到得了读者眼前；
 * 另开一张来源状态表等于让读者去两个地方找同一种事。
 *
 * 两种状态分开，**永远不共用一句话**：
 * - `silent`：活着的源，但**超过它自己的静默窗口没有新条目**（新闻源 24 小时）。`lastNewItemAt`
 *   是**最后一次真的带来新条目**的时刻，不是"最后一次采集成功"——每 15 分钟都成功、抓回来全是
 *   被去重挡掉的旧条目时，后者永远是"刚才"。写不出这个时刻就不报静默，宁可不说话。
 * - `failed`：连续采集失败（与「静默」是两条事件）。
 *
 * 正常的源**不进这个列表**：没有条目就是没有条目，不是"缺什么"。
 */
export type BriefingNewsSource = Readonly<{
  sourceId: string
  /** 读者看得见的名字，来自来源注册表；渲染层不再自己查表。 */
  name: string
  state: 'silent' | 'failed'
  /** `silent`：最后一次真的带来新条目的时刻（UTC）。 */
  lastNewItemAt?: string
  /** `silent`：距那一刻过去了多少小时（取整，只用于句子里的数字）。 */
  silentHours?: number
  /** `failed`：连续失败次数。 */
  consecutiveFailures?: number
}>

/**
 * The transmission channel a scheduled event uses to reach BTC/ETH. Policy, inflation, labor,
 * liquidity, ETF flows, regulation, stablecoins and exchange risk are the channels a crypto desk
 * trades; `asia-risk` and `commodity` are regional spillovers that only matter when the read names
 * that transmission, so they rank below the crypto-native channels by default.
 */
export const briefingNextRelevanceRoles = [
  'rate-policy', 'inflation', 'labor', 'liquidity', 'etf', 'regulation',
  'stablecoin', 'exchange-risk', 'asia-risk', 'commodity'
] as const

export type BriefingNextRelevanceRole = (typeof briefingNextRelevanceRoles)[number]

export type BriefingNextRelevance = Readonly<{
  /** 0-100: higher means the event transmits more directly to BTC/ETH. */
  score: number
  role: BriefingNextRelevanceRole
  /** Stable machine code for the channel; reader copy is written by the editor, never this. */
  reasonCode: string
}>

export type BriefingNextItem = Readonly<{
  eventKey: string
  title: string
  titleKey?: string
  at: string
  importance?: 'high' | 'medium' | 'low'
  category: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  countryCode?: string
  countryName?: string
  consensus?: string
  previous?: string
  /**
   * 官方只公布了日期、没有公布时刻（`MI-1-R39` §4，schema 16）。
   *
   * 与 `BriefingMacroItem` 同一对字段、同一条规矩：`at` 只是排序位，正文只画 `releaseDate` +
   * 「发布时间未公布」，不许把 `at` 印成时刻。老文档没有这一对 = `at` 就是来源公布的时刻。
   */
  releaseTimeNotPublished?: true
  /** 与 `releaseTimeNotPublished` 成对：来源公布的**日期**（`YYYY-MM-DD`，不是瞬时）。 */
  releaseDate?: string
  /**
   * Why this event ranks where it does for a crypto reader. Optional because editions stored before
   * the ranking existed carry no relevance, and those must keep rendering.
   */
  relevance?: BriefingNextRelevance
  /** Editorial: why this event is the focus, and what each surprise would imply. */
  why?: string
  watch?: readonly Readonly<{ condition: string; implication: string }>[]
}>

