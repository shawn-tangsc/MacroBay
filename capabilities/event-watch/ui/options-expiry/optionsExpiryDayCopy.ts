import type { MarketCalendarOptionsExpiry } from '@capabilities/event-watch/browser'
import {
  optionsExpiryCopyBase,
  optionsExpiryEventKey,
  optionsExpiryStateWordKey,
  optionsExpiryTotalCopy as totalCopy,
  type OptionsExpiryTotalCopy
} from '../calendar/optionsExpiryCopy'
import { formatDashboardNotional } from '@capabilities/shared-contracts'
import type { OptionsExpiryVenueCurrency } from './optionsExpiryVenueLink'

/**
 * 期权到期那一行的**文案与数字**：四态各出各的词，读得到几条腿就出几条。
 *
 * 口径写在这里、不许在渲染处重判（定稿表 `pages.intelligence.portal.calendar.optionsExpiry`）：
 * 1. 三个「没有数字」的词**不许互换**：未接入＝源没接；暂时读不到＝接了、这次失败；未提供＝有 OI、没标的价。
 *    四态**照常出这一行**——它不是「没有到期」。
 * 2. `available` 出 BTC / ETH 两腿金额与占比；`{calls}`/`{puts}` 是 0–100 的整数，来自同一份 OI 快照。
 * 3. `totalNotionalUsd` **不画**（那是卡片合计的）。`unreadable` / `missing-underlying-price`
 *    **有几条腿出几条**：有数那条出金额，缺的那条**不出**（不补 0、不拿另一条顶）；状态词在全块说**一次**。
 *    `not-collected` 一条腿都不出——「还没采」旁边摆数字是自相矛盾。
 * 4. 覆盖范围**每个落点只说一次**：卡片是来源位「仅 Deribit」+ 金额；抽屉是标签「Deribit 当日合计」
 *    + 两腿，**不再并排来源位**（界面结论 §2.1）。交易所名必须留在可见那一行——规模只算一家，
 *    读者得看得见，不能当成全市场的到期量；所以 ⓘ 的范围句只说不含哪些平台、**不重复交易所名**。
 *    标签是「Deribit 当日合计」不是「月度规模」——这个数是当日日/周/月三档之和，标签必须跟数走
 *    （Chief 2026-11-26 定）。
 *
 * 金额走全仓统一的 `formatDashboardNotional`，时刻由调用方用壳的格式化器按 UTC 渲染（带时区标识）。
 */
export { optionsExpiryCopyBase, optionsExpiryEventKey, type OptionsExpiryTotalCopy }

export type OptionsExpiryLeg = Readonly<{
  symbol: 'BTC' | 'ETH'
  /** 有数那条的金额；缺标的价那条没有金额。 */
  amount?: string
  share?: string
  /** 缺标的价那条原位说的那个词（「未提供」）——按资产成立的事实，不补 0。 */
  word?: string
}>

export type OptionsExpiryDayCopy = Readonly<{
  state: MarketCalendarOptionsExpiry['state']
  /** 规模标签（`sizeLabel`）：数字块与三个词都挂在它后面。 */
  label: string
  /**
   * 各腿的金额与占比，顺序固定 BTC → ETH。
   *
   * `available` 两条都在；`unreadable` / `missing-underlying-price` **有几条出几条**（契约允许
   * 详情里一条有数一条缺，详情就该把有数那条放出来）；`not-collected` 一条都不出——那句是
   * 「还没采」，同一块里再摆数字是自相矛盾。
   */
  legs?: readonly OptionsExpiryLeg[]
  /** 非 `available` 时那三个词之一。 */
  word?: string
  /**
   * **详情那张三档小表**（PRD §2⑧，Chief 2026-11-26 定稿）：一行 = 当天有数据的一档，只有档位名
   * 与这一档的规模；不加表头、不算百分比、不摆合计（合计仍在上面那个数字块里）。
   *
   * - 行序固定 月 → 季 → 周 → 日（同刻时与当日列表一个序）；`period` 是开集，闭集外一律落到
   *   `cadence.other`，**绝不把源给的档位码印给读者**。
   * - 当天没有的档**不出这一行**（不是补一行空）。
   * - 某一档缺标的价格：这一行照四态说词，合计位说同一个词——不许冒出少算后的数字。
   */
  series?: readonly OptionsExpirySeriesRow[]
  /**
   * ⓘ：**这一块的全部说明句**，正文只留数字（用户 2026-11-26：正文那两句是废话）。
   * 顺序固定：范围（`scopeSentence`）→ 更早没有记录（`historyNote`）→ 快照时刻 → 单所口径。
   * 范围与历史与状态无关，四个状态都带上；后两句只在有数时才有意义。
   */
  helpLines: readonly string[]
  /** 详情块底那行外链的标签（`venueOpen`：查看期权页）。不带交易所名。 */
  venueOpen: string
  /** 外链的读屏名模板（`venueOpenAria`，含 `{currency}`）：可见文字不带目的地，读屏要带。 */
  venueOpenAria: string
  /**
   * 重要到期日固定解读（用户 2026-12-26 同意）：只在周/月/季到期时出，按当天最高档取一条；
   * 没有统计倍数的每日到期不出。数字与样本量是固定文案，不调模型、不现场计算。
   */
  impact?: OptionsExpiryImpactCopy
}>

/**
 * 三档小表的一行：档位名 + 这一档的规模（或那个词）。
 *
 * 与契约同形，也是**判别联合**：有数那一支必然带两条腿，缺价那一支只有一个词。这样
 * 「腿缺席时怎么兜」在类型层就不存在——读方不用再判「腿在不在」，按 `state` 两支各取各的。
 */
export type OptionsExpiryImpactTier = 'weekly' | 'monthly' | 'quarterly'

export type OptionsExpiryImpactCopy = Readonly<{
  tier: OptionsExpiryImpactTier
  title: string
  line: string
  caveat: string
}>

export type OptionsExpirySeriesRow = Readonly<{
  /** 档位的闭集 key：`monthly` / `weekly` / `daily` / `quarterly`，闭集外一律 `other`。源给的档位码不进这里。 */
  tier: string
  label: string
  /** 这一档的到期瞬时（ISO）：列表行要用它渲染时刻，原值不直接印给读者。 */
  at: string
}> & (
  | Readonly<{
    state: 'available'
    amount: string
    /**
     * 这一档**按币种拆开**的腿（BTC → ETH）：点开某一档的详情时读者要看的就是它——那一档里
     * BTC 与 ETH 各自的规模与看涨看跌，而不是两币相加的一个数（Chief 2026-11-26）。
     * 金额必然有：这一档有数才会有腿，没有「用词代替金额」那一支。
     */
    btc: OptionsExpiryTierLeg
    eth: OptionsExpiryTierLeg
  }>
  | Readonly<{ state: 'missing-underlying-price'; word: string }>
)

/**
 * 卡片上**合计**那一位：一个数（BTC + ETH）或三个「没有数字」的词之一。
 *
 * - `available` 且契约给了 `totalNotionalUsd` → 金额（`formatDashboardNotional`，不手拼）；
 * - `available` 但合计缺席（只有一条腿有数）→ **未提供**，不用 0、也不拿那条腿顶（0 是一个数，不是「没有」）；
 * - 其余三态各出各自的词。
 *
 * 这一行读作 **「仅 Deribit ｜ $1.20B」**：来源位 + 金额/词 + ⓘ，**不印规模标签**。
 * 标签（`sizeLabel`）自带 Deribit、是给详情写的（PRD §2③），并排就是一行两个 Deribit；
 * 卡片要的覆盖范围由来源位说清（PRD §2②）。
 */
export function optionsExpiryTotalCopy(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string
): OptionsExpiryTotalCopy {
  return totalCopy(entry, resolveKey, formatDashboardNotional)
}

export function optionsExpiryDayCopy(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string,
  formatInstant: (instant: string) => string
): OptionsExpiryDayCopy {
  const label = resolveKey(`${optionsExpiryCopyBase}.sizeLabel`)
  /**
   * 逐腿一条规则，四态共用（渲染处不再判）：
   * - 有数那条：金额 + 占比；
   * - `missing-underlying-price`：缺的那条**原位写「未提供」**——「有 OI、没标的价」是**按资产**
   *   成立的事实（PRD 判据 11：BTC 有数、ETH 缺，就 BTC 给数、ETH 写未提供），压在腿上读者才知道
   *   缺的是哪一条；这一支行尾不再重复同一个词；
   * - `unreadable` / `not-collected`：缺的那条**不出**——失败的是这一次读、或这一块还没采，
   *   压在资产上就是替它断言一个不是它的原因；
   * - `not-collected` 一条腿都不出；合计始终不出（那是卡片的）。
   */
  const symbols = [['BTC', entry.btc], ['ETH', entry.eth]] as const
  const stateWord = entry.state === 'available'
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.${optionsExpiryStateWordKey[entry.state]}`)
  const legs = entry.state === 'not-collected'
    ? []
    : symbols.flatMap(([symbol, leg]) =>
      leg !== undefined
        ? [legCopy(symbol, leg, resolveKey)]
        : entry.state === 'missing-underlying-price' && stateWord !== undefined
          ? [{ symbol, word: stateWord }]
          : [])
  // 同一个词一行只说一次：已经压在缺的那条腿上，行尾就不再重复。
  const word = legs.some((leg) => leg.word !== undefined) ? undefined : stateWord
  /**
   * 说明句全进 ⓘ（用户 2026-11-26）：正文只留「标签 + 腿 + 状态词」，读起来就是那一行数字。
   * 范围与历史**与状态无关**（讲的是这个数怎么来、更早的为什么没有），所以先算好、四态都带。
   */
  const explain = [
    resolveKey(`${optionsExpiryCopyBase}.scopeSentence`),
    resolveKey(`${optionsExpiryCopyBase}.historyNote`)
  ].filter((line) => line !== '')
  const series = seriesRows(entry, resolveKey)
  const seriesField = series.length === 0 ? {} : { series }
  const impact = optionsExpiryImpactOf(entry, resolveKey)
  const impactField = impact === undefined ? {} : { impact }
  if (entry.state !== 'available') {
    return {
      state: entry.state,
      label,
      helpLines: explain,
      venueOpen: resolveKey(`${optionsExpiryCopyBase}.venueOpen`),
      venueOpenAria: resolveKey(`${optionsExpiryCopyBase}.venueOpenAria`),
      ...seriesField,
      ...impactField,
      ...(word === undefined ? {} : { word }),
      ...(legs.length === 0 ? {} : { legs })
    }
  }
  const caveat = resolveKey(`${optionsExpiryCopyBase}.caveat`)
  const snapshot = entry.snapshotAt === undefined
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.snapshot`).replace('{time}', formatInstant(entry.snapshotAt))
  return {
    state: entry.state,
    label,
    legs,
    ...seriesField,
    ...impactField,
    helpLines: [...explain, ...(snapshot === undefined ? [] : [snapshot]), caveat].filter((line) => line !== ''),
    venueOpen: resolveKey(`${optionsExpiryCopyBase}.venueOpen`),
    venueOpenAria: resolveKey(`${optionsExpiryCopyBase}.venueOpenAria`)
  }
}

/** 当天最高一档到期（季 > 月 > 周 > 日）；只有周/月/季出重要到期解读，纯日到期不出。 */
export function optionsExpiryImpactOf(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string
): OptionsExpiryImpactCopy | undefined {
  const tiers = new Set(orderedSeries(entry).map((row) => tierLabel(row.period, resolveKey).tier))
  const tier: OptionsExpiryImpactTier | undefined = tiers.has('quarterly') ? 'quarterly'
    : tiers.has('monthly') ? 'monthly'
      : tiers.has('weekly') ? 'weekly' : undefined
  if (tier === undefined) return undefined
  const title = resolveKey(`${optionsExpiryCopyBase}.impact.title`)
  const line = resolveKey(`${optionsExpiryCopyBase}.impact.${tier}`)
  const caveat = resolveKey(`${optionsExpiryCopyBase}.impact.caveat`)
  return { tier, title, line, caveat }
}

/**
 * 某一档的详情（Chief 2026-11-26：读者「也不给我点」——档位行要能点开看数字）。
 *
 * 一次只讲**这一档**：档位名、到期时刻、这一档里 BTC 与 ETH 各自的规模与看涨看跌，
 * 说明句沿用当日那一块的 `helpLines`（范围 / 更早没有记录 / 快照时刻 / 单所口径）——
 * 不给档位另写一套口径，否则同一天两个地方两套说法。
 */
export type OptionsExpiryTierCopy = Readonly<{
  /** 档位的闭集 key（与列表行同一个）：调用方用它认行。 */
  tier: string
  label: string
  /**
   * 抽屉头部标题：**档位名 + 覆盖范围**（`{tier} · {venue}`）。这一层不是一条事件，不该顶着
   * 「事件详情」；范围只说在这里，正文与 ⓘ 里不再出现交易所名（界面设计 2026-11-26）。
   */
  title: string
  /** 「到期时刻 {time}」：时刻由调用方按壳的格式化器渲染，原文不进散文。 */
  expiresAt: string
  /** 这一档的到期瞬时（ISO）：详情抽屉的播报与 `when` 要用原值，不拿渲染后的句子反解。 */
  at: string
  helpLines: readonly string[]
  /** 详情块底那行外链的标签（`venueOpen`：查看期权页）。不带交易所名。 */
  venueOpen: string
  /** 外链的读屏名模板（`venueOpenAria`，含 `{currency}`）：可见文字不带目的地，读屏要带。 */
  venueOpenAria: string
  /**
   * 块底外链给哪几个币种：**按那天这个币种有数**算，不是「这一档有数」（Chief 2026-11-26）。
   *
   * 两者在缺标的价的那天会分叉：这一档没有数、那天 BTC 却有数——按这一档算，读者在这一层
   * 就看不到 BTC 的入口，而当日那一块里明明有。所以这份清单从**当天的腿**里取，
   * 档位有没有数是另一件事（那一档照四态说词、不摆数）。
   */
  dayCurrencies: readonly OptionsExpiryVenueCurrency[]
}> & (
  | Readonly<{
    state: 'available'
    /** 这一档的合并数（两币相加）：详情里**常显**在腿上面，腿在它下面。 */
    amount: string
    /**
     * 这一档按币种拆开的腿，顺序 BTC → ETH。契约是判别联合：`available` 的两条腿**必然都在**，
     * 所以这里没有「腿缺席时怎么兜」的分支，腿上的金额也必然是数（不是那个词）。
     */
    legs: readonly OptionsExpiryTierLeg[]
  }>
  | Readonly<{ state: 'missing-underlying-price'; word: string }>
)

/** 档位详情的一条腿：**金额必然有**（那一档有数才会有腿），没有「词代替金额」这一支。 */
export type OptionsExpiryTierLeg = Readonly<{ symbol: 'BTC' | 'ETH'; amount: string; share?: string }>

export function optionsExpiryTierCopy(
  day: OptionsExpiryDayCopy,
  tier: string,
  resolveKey: (key: string) => string,
  formatInstant: (instant: string) => string
): OptionsExpiryTierCopy | undefined {
  // 找不到这一档就是不画：列表里的档位行都来自同一份 `series`，找不到说明这一天换了数据。
  const row = day.series?.find((candidate) => candidate.tier === tier)
  if (row === undefined) return undefined
  return {
    tier: row.tier,
    label: row.label,
    title: resolveKey(`${optionsExpiryCopyBase}.tierDetailTitle`)
      .replace('{tier}', row.label)
      .replace('{venue}', resolveKey(`${optionsExpiryCopyBase}.venueOnly`)),
    expiresAt: resolveKey(`${optionsExpiryCopyBase}.expiresAt`).replace('{time}', formatInstant(row.at)),
    at: row.at,
    helpLines: day.helpLines,
    venueOpen: resolveKey(`${optionsExpiryCopyBase}.venueOpen`),
    venueOpenAria: resolveKey(`${optionsExpiryCopyBase}.venueOpenAria`),
    // 外链按**那天有数**的币种出：缺标的价格的那天，这一档没数、另一币种却有数（见类型上的说明）。
    dayCurrencies: dayCurrencyLinks(day),
    // 与契约那两支一一对应：有数就是「合并数常显 + 腿在下面」，缺价只有一个词（不补 0）。
    ...(row.state === 'available'
      ? { state: 'available' as const, amount: row.amount, legs: [row.btc, row.eth] as const }
      : { state: 'missing-underlying-price' as const, word: row.word })
  }
}

/**
 * 那天有数的币种（给块底外链用）：只有**带金额**的那几条腿算「有数」。
 *
 * 缺标的价格那条腿在原位写的是那个词（`word`），它没有数——不给它一个点了看不到东西的入口。
 * 这两天两个面（当日那一块、档位详情）用的是同一条判据，各自渲染时不再重判。
 */
export function dayCurrencyLinks(day: OptionsExpiryDayCopy): readonly OptionsExpiryVenueCurrency[] {
  return (day.legs ?? []).flatMap((leg) => leg.amount === undefined ? [] : [leg.symbol])
}

/**
 * 档位名的闭集：`day`/`week`/`month`/`quarter` 各自有键，**闭集外的一律 `other`**。
 * 源给的档位码只用来判序与做 `key`，不进任何一句可见文案。
 */
const seriesLabelKeys = Object.freeze({
  day: 'daily', week: 'weekly', month: 'monthly', quarter: 'quarterly'
} as const)
/** 行序：月 → 季 → 周 → 日；闭集外排最后（与当日列表同一个序）。 */
const seriesOrder: Readonly<Record<string, number>> = Object.freeze({ month: 0, quarter: 1, week: 2, day: 3 })

/** 这一天的各界按**同一个序**排（月 → 季 → 周 → 日，闭集外最后）：详情小表与列表行共用它。 */
function orderedSeries(entry: MarketCalendarOptionsExpiry): readonly NonNullable<MarketCalendarOptionsExpiry['series']>[number][] {
  if (entry.series === undefined || entry.series.length === 0) return []
  return [...entry.series].sort((left, right) => (seriesOrder[left.period] ?? 9) - (seriesOrder[right.period] ?? 9))
}

/** 档位: 闭集 key 与它的可见名——两处落点共用一次映射，闭集外的源值绝不印给读者。 */
function tierLabel(period: string, resolveKey: (key: string) => string): { tier: string; label: string } {
  const tier = (seriesLabelKeys as Readonly<Record<string, string>>)[period] ?? 'other'
  return { tier, label: resolveKey(`${optionsExpiryCopyBase}.cadence.${tier}`) }
}

function seriesRows(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string
): readonly OptionsExpirySeriesRow[] {
  const notProvided = resolveKey(`${optionsExpiryCopyBase}.notProvided`)
  return orderedSeries(entry)
    .map((row) => {
      const { tier, label } = tierLabel(row.period, resolveKey)
      // 金额只在这一档自己 `available` 时才有：缺标的价格时整档没有数字，说词。
      // 分支与契约那两支一一对应：`available` 必带两条腿（没有「只有一条腿」的合法形状）。
      return row.state === 'available'
        ? { tier, label, at: row.scheduledAt, state: 'available' as const,
          amount: formatDashboardNotional(row.notionalUsd),
          // 两币各自的腿跟着这一档走：点开那一档要看的正是它们（契约保证加起来等于上面那个数）。
          btc: tierLegOf('BTC', row.btc, resolveKey), eth: tierLegOf('ETH', row.eth, resolveKey) }
        : { tier, label, at: row.scheduledAt, state: 'missing-underlying-price' as const, word: notProvided }
    })
}

/** 档位详情的一条腿：`available` 的腿一定带金额，所以这里不碰那个词。 */
function tierLegOf(
  symbol: 'BTC' | 'ETH',
  leg: Readonly<{ notionalUsd: number; callShare?: number; putShare?: number }>,
  resolveKey: (key: string) => string
): OptionsExpiryTierLeg {
  const share = leg.callShare === undefined || leg.putShare === undefined
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.callsPuts`)
      .replace('{calls}', String(Math.round(leg.callShare * 100)))
      .replace('{puts}', String(Math.round(leg.putShare * 100)))
  return share === undefined
    ? { symbol, amount: formatDashboardNotional(leg.notionalUsd) }
    : { symbol, amount: formatDashboardNotional(leg.notionalUsd), share }
}

function legCopy(
  symbol: 'BTC' | 'ETH',
  leg: Readonly<{ notionalUsd: number; callShare?: number; putShare?: number }>,
  resolveKey: (key: string) => string
): OptionsExpiryLeg {
  const amount = formatDashboardNotional(leg.notionalUsd)
  // 占比成对出现（契约保证）；没有 OI 时两者一起缺席，不许写 0。
  const share = leg.callShare === undefined || leg.putShare === undefined
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.callsPuts`)
      .replace('{calls}', String(Math.round(leg.callShare * 100)))
      .replace('{puts}', String(Math.round(leg.putShare * 100)))
  return share === undefined ? { symbol, amount } : { symbol, amount, share }
}
