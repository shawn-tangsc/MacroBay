import { CircleHelp } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'

import { formatBriefingValue } from '../../../contracts/dailyBriefingFormat'
import { changeLedRowCopy, formatRowChange } from '../../../contracts/dailyBriefingMarkdown'
import { formatBriefingChange } from '../../../contracts/dailyBriefingFormat'
import type { BriefingDataGroups } from '../../../contracts/dailyBriefingDataGroups'
import type { BriefingMarketRow, BriefingPulseRow } from '../../../contracts/dailyBriefing'
import type { PolicyPathOutcome } from '../../../contracts/policyPath'
import type { DailyBriefingText } from './dailyBriefingText'
import { fearGreedBucketTone, resolveFearGreedSnapshotBucket } from '../../../contracts/intelligenceQueryContracts'
import { changeArrowFor, paymentDirectionFor, type changeArrowWords, type fearGreedBucketWords, type paymentDirectionWords, type policyGaugeWords } from './dailyBriefingPaymentDirections'
import { fallbackLabel, keyMeta, policyOutcomeLabel, rowLabel, toneFor } from './briefingPosterRowCopy'
import { briefRowFigures } from '../../../contracts/dailyBriefingRowFigures'
import { OI_SPARK, POLICY_GAUGE, PRICE_AREA, oiSparkPoints, policyGaugeArcs, policyGaugeLegend, policyGaugeSegments, policyGaugeTrack, priceCurvePaths } from './briefingDataGeometry'
import { policyGaugePaint, policyGaugeTrackPaint } from './policyGaugePaint'

/**
 * The data region, drawn once for the exported card.
 *
 * It takes the partition, not the document: the blocks and the rows they hold are decided before this
 * component runs, so it cannot invent a second opinion about where a reading belongs. The gauge's
 * arithmetic and the price geometry live in pure functions next door, because the assertions count
 * vertices and compare two renders — numbers, not pixels.
 */
export function BriefingDataArea({ groups, text, locale, formatTime, paymentDirectionsCompact, policyWords, changeArrows, fearGreedBuckets, resolveProductText }: Readonly<{
  groups: BriefingDataGroups
  text: DailyBriefingText
  /** ⓘ 的文案解析器：与页面其它 ⓘ 走同一个解析入口。 */
  resolveProductText: (key: string) => string
  locale: 'zh-CN' | 'en-US'
  formatTime: (value: string, precision?: 'minute' | 'second') => string
  paymentDirectionsCompact: paymentDirectionWords
  policyWords: policyGaugeWords
  /** The ↑/↓ glyphs, owned by the positioning copy; the card prints no arrow of its own. */
  changeArrows: changeArrowWords
  /** The fear-and-greed band words: the band itself is derived from the score, never stored. */
  fearGreedBuckets: fearGreedBucketWords
}>): React.ReactElement {
  const policy = groups.policyPath
  const readings = groups.readings
  const leverage = groups.leverage
  return <div className="mi-brief-poster__data" data-briefing-data-region="true">
    {/* One row, three cards: BTC, ETH, then the rate card — the order the approved sheet has. */}
    <div className="mi-brief-poster__card-row" data-briefing-card-row="true">
      {groups.price.map((row) => <PriceCard key={row.id} row={row} text={text} locale={locale} formatTime={formatTime} changeArrows={changeArrows} />)}
      {policy && policy.visibility !== 'hidden' ? <PolicyCard policy={policy} text={text} locale={locale} formatTime={formatTime} words={policyWords} windowEnd={groups.windowEnd} editionDate={groups.editionDate} /> : null}
    </div>
    {groups.funds.length > 0 ? <div className="mi-brief-poster__funds-block" data-briefing-funds-row="true">
      {/* 「资金」组也要有一处说清极值签的规则：这一组现在装 ETF 与稳定币，ETF 有 30 个交易日序列，
          日收盘读口接上后这一组就会出签。规则不是状态，所以常驻——不随某天有没有极值忽隐忽现
          （忽隐忽现会让读者以为"今天有特殊规则"）。只放分位这一条：这一组本来就不印窗口词。 */}
      <span className="mi-brief-poster__block-head">
        <span className="mi-brief-poster__block-title">{text.groups.funds}</span>
        <Popover
          lines={[{ labelKey: 'pages.intelligence.portal.dashboard.dailyBriefing.marketsPercentileNote' }]}
          resolveText={resolveProductText}
          trigger={(triggerProps) => <IconButton
            {...triggerProps}
            ariaLabelKey="pages.intelligence.portal.dashboard.dailyBriefing.marketsPercentileNote"
            dataAttributes={{ 'data-funds-note': 'true' }}
            icon={CircleHelp}
            resolveText={resolveProductText}
            size="sm"
            variant="plain"
          />}
        />
      </span>
      {/* Three fixed columns: a missing row leaves its cell empty instead of stretching the other two,
          so a value stays under the same heading on every edition. */}
      <div className="mi-brief-poster__figure-line">{groups.funds.map((row) => <Figure key={row.id} row={row} text={text} locale={locale} buckets={fearGreedBuckets} arrows={changeArrows} />)}</div>
    </div> : null}
    {readings.length > 0 ? <div className="mi-brief-poster__market-block" data-briefing-market-row="true">
      <span className="mi-brief-poster__block-head">
      <span className="mi-brief-poster__block-title">{text.sections.markets}</span>
        {/* 段标题行尾的 ⓘ（用户 2026-11-28）：两件读者自己会算、算完会对不上而来问的事——
            变化相对哪个收盘、以及为什么三个数相加不等于 10Y。说明只进 ⓘ，不铺在卡面。
            它是标题的兄弟，不嵌进标题里：标题要保持一段纯文本（定值与行线判据都按它算）。 */}
        <Popover
          /* 一句话也走 `lines`：门禁认的是 ⓘ 的入口（`lines=` / `content=` / `helpTrigger`），
             `labelKey=` 这条旧入口它不认——同一颗 ⓘ，换一个它看得见的写法，别让它当正文报红。 */
          lines={[
            { labelKey: 'pages.intelligence.portal.dashboard.dailyBriefing.marketsNote' },
            { labelKey: 'pages.intelligence.portal.dashboard.dailyBriefing.marketsPercentileNote' }
          ]}
          resolveText={resolveProductText}
          trigger={(triggerProps) => <IconButton
            {...triggerProps}
            ariaLabelKey="pages.intelligence.portal.dashboard.dailyBriefing.marketsNote"
            dataAttributes={{ 'data-markets-note': 'true' }}
            icon={CircleHelp}
            resolveText={resolveProductText}
            size="sm"
            variant="plain"
          />}
        />
      </span>
      {/* 固定三列，按三行切分（用户 2026-11-28）：利率三格与「纳指·美元·黄金」同一形态。
          每行缺的格子补空节点，不拉伸——「三格两读数」必须可数，不能靠别处猜。 */}
      {chunk(readings, 3).map((line, index) => <div className="mi-brief-poster__figure-line" key={`figure-line-${index}`}>
        {line.map((row) => <Figure key={row.id} row={row} text={text} locale={locale} buckets={fearGreedBuckets} arrows={changeArrows} hideChangeWindow />)}
        {Array.from({ length: 3 - line.length }, (_, empty) => <div key={`empty-${empty}`} data-reading-empty="true" aria-hidden="true" />)}
      </div>)}
    </div> : null}
    {leverage && leverage.visibility !== 'hidden' ? <div className="mi-brief-poster__leverage" data-briefing-leverage-block="true">
      <span className="mi-brief-poster__leverage-title">{text.sections.leverage}</span>
      {(['btc', 'eth'] as const).map((asset) => {
        const entry = leverage[asset]
        const rate = entry.fundingRate
        const change = entry.change24hPct
        const spark = entry.series ? oiSparkPoints(entry.series.map((point) => point.value)) : ''
        // The 24-hour change is the card's point: the amount is a level, and a level does not say
        // whether positioning is being added or taken off. The tone rides on this number, never on the
        // funding rate beside it, or the colour and the arrow would belong to different facts.
        return <div className="mi-brief-poster__card mi-brief-poster__leverage-card" key={asset} data-briefing-leverage-card={asset} data-tone={change === undefined || change === 0 ? undefined : change > 0 ? 'up' : 'down'}>
          <span className="mi-brief-poster__leverage-copy" data-briefing-leverage-copy="true">
            <span>{text.positioningChange.replace('{asset}', asset.toUpperCase())}</span>
            {/* The level is the trunk and the change sits beside it: a percentage without its base says
                nothing about how much is open, and the change keeps the colour and the arrow. */}
            <span className="mi-brief-poster__leverage-figures">
              <b className="mi-brief-poster__leverage-amount">{entry.openInterestUsd !== undefined ? `$${(entry.openInterestUsd / 1e9).toFixed(2)}B` : text.noValue}</b>
              <b className="mi-brief-poster__leverage-change" data-briefing-oi-change={asset}>{changeCopy(change, changeArrows, text.noValue)}</b>
            </span>
            <small>1h {entry.change1hPct !== undefined ? `${changeArrowFor(entry.change1hPct, changeArrows)}${Math.abs(entry.change1hPct).toFixed(1)}%` : text.noValue} · {text.positioningFee} {rate === undefined ? text.noValue : `${rate > 0 ? '+' : ''}${rate.toFixed(4)}%`} {paymentDirectionFor(rate, paymentDirectionsCompact)}</small>
          </span>
          {/* Only when the edition carries a series: no series means no element at all, never a flat
              placeholder line, because a flat line claims nothing moved. */}
          {spark ? <svg className="mi-brief-poster__leverage-spark" data-briefing-oi-spark={asset} width={60} height={26} viewBox={`0 0 ${OI_SPARK.width} ${OI_SPARK.height}`} role="img" style={{ color: '#8a5a35' }} aria-label={`${asset.toUpperCase()} ${text.sections.leverage}`}>
            <polyline points={spark} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" />
            {sparkEnd(spark) ? <circle cx={sparkEnd(spark)!.x} cy={sparkEnd(spark)!.y} r="1.5" fill="currentColor" /> : null}
          </svg> : null}
        </div>
      })}
    </div> : null}
  </div>
}

/**
 * One cell, in two parts: the level it reports and the change beside it.
 *
 * A change is a number, not a sentence: `↑0.08%` with its arrow and colour is a figure, while "24h" and
 * "+0.08%" at one weight read as prose. The window word appears only when it is *not* the block's own —
 * the block already says 过去 24 小时数据 — and the tone rides on the change alone, because a tinted level
 * reads as a move.
 */
type CellChange = Readonly<{ text: string; window?: string; tone?: 'up' | 'down'; arrow?: string }>
type CellBand = Readonly<{ text: string; tone?: 'up' | 'down' }>
type CellCopy = Readonly<{ primary: string; primaryTone?: 'up' | 'down'; band?: CellBand; change?: CellChange; note?: string }>

function cellCopy(row: BriefingMarketRow | BriefingPulseRow, text: DailyBriefingText, locale: 'zh-CN' | 'en-US', buckets: fearGreedBucketWords, arrows: changeArrowWords): CellCopy {
  // 缺值就**整格不出、一个字也不写**（用户 2026-11-06 令：「没拿到/没数据」这类话从正文里去掉）。
  // 解释这件事只属于右列「数据缺口与限制」：正文里写一句"这次没取到"，读者读到的是"这张简报不可信"。
  if (row.state === 'unavailable') return { primary: '' }
  const level = formatBriefingValue(row.value, text.noValue, locale)
  // The arrow carries the direction, so the number beside it must not repeat it: "↓+1.7B" is one fact
  // stated twice, and the plus is what a reader trips over.
  const magnitude = (value: string): string => value.replace(/^[+\-]/, '')
  const windowWord = (window: string): string =>
    window === '24h' || window === '1d' ? '' : (text.changeWindows[window as keyof typeof text.changeWindows] ?? window)
  const changeOf = (value: number, window: string, printed: string): CellChange => {
    const word = windowWord(window)
    const tone = value === 0 ? undefined : value > 0 ? 'up' as const : 'down' as const
    return { text: magnitude(printed), ...(word ? { window: word } : {}), ...(tone ? { tone, arrow: changeArrowFor(value, arrows) } : {}) }
  }
  if (row.id === 'stablecoin') {
    const day = (row.auxiliaryChanges ?? []).find((change) => change.window === '1d' && change.unit === 'usd')
    if (!day || day.unit !== 'usd') return { primary: level }
    return { primary: level, change: changeOf(day.value, '1d', formatBriefingChange({ value: day.value, unit: 'usd' }, locale)) }
  }
  if (row.id === 'fear-greed') {
    // The band is derived from the score by the collector's own table: the document holds the number,
    // and a stored band would be the same fact twice — disagreeing at 24/25 the moment one moves.
    const band = row.value ? resolveFearGreedSnapshotBucket(row.value.number) : undefined
    // The band's tone comes from the same row of the same table: band, word and colour move together.
    const tone = row.value ? fearGreedBucketTone(row.value.number) : undefined
    const bandPart = band ? { text: `（${buckets[band]}）`, ...(tone && tone !== 'flat' ? { tone } : {}) } : undefined
    if (!row.change) return { primary: level, ...(bandPart ? { band: bandPart } : {}), ...(row.changeReason ? { note: text.changeReasons[row.changeReason] ?? '' } : {}) }
    return { primary: level, ...(bandPart ? { band: bandPart } : {}), change: changeOf(row.change.value, row.change.window, formatRowChange(row.change, text, locale)) }
  }
  // The index row reads its close too — the level is what the reader came for, and the 24h percentage is
  // the move beside it. Note where that percentage lives: this row's `change` is null by construction and
  // the percentage sits in `value`, so requiring `change` here made the branch unreachable in production
  // while a fixture that invented a `change` kept it green.
  if ('close' in row && row.close !== undefined && row.value !== null) {
    return {
      primary: formatBriefingValue({ number: row.close.value, format: 'level' }, text.noValue, locale),
      change: changeOf(row.value.number, row.window, formatBriefingChange({ value: row.value.number, unit: 'percent' }, locale))
    }
  }
  if (row.id === 'etf-btc' || row.id === 'etf-eth') {
    // The cell's one real number is the day's net flow, so it takes the primary slot: leaving the size
    // (which this version does not collect) in front of it hid the only figure the row has. The size
    // slot keeps its dash and its reason underneath, and the flow is tinted by its sign like any other
    // signed change.
    // One number, and nothing explaining it: the size this version does not collect is our own gap, not
    // something the reader can act on, so it does not take a line on the sheet.
    const flowValue = row.value?.number
    return {
      primary: row.value === null ? text.noValue : formatBriefingValue(row.value, text.noValue, locale),
      ...(flowValue === undefined || flowValue === 0 ? {} : { primaryTone: flowValue > 0 ? 'up' as const : 'down' as const })
    }
  }
  return row.change
    ? { primary: level, change: changeOf(row.change.value, row.change.window, formatBriefingChange({ value: row.change.value, unit: row.change.unit === 'points' ? 'percent' : row.change.unit }, locale)) }
    : { primary: level, ...(keyMeta(row, text, locale) ? { note: keyMeta(row, text, locale) } : {}) }
}


function Figure({ row, text, locale, buckets, arrows, hideChangeWindow = false }: Readonly<{
  row: BriefingMarketRow | BriefingPulseRow
  text: DailyBriefingText
  locale: 'zh-CN' | 'en-US'
  buckets: fearGreedBucketWords
  arrows: changeArrowWords
  /**
   * 行内不再印变化窗口（界面设计 2026-11-28）：「行情与情绪」这一段的窗口由段标题的 ⓘ 说一次，
   * 每格再印一遍是同一件事说四次——而且正是 10Y 名称被省略号吃掉三个字的原因。
   * 复制文本没有 ⓘ，那边仍逐格印，所以这个开关只在海报的这一段打开。
   */
  hideChangeWindow?: boolean
}>): React.ReactElement {
  const amplitude = 'amplitude' in row ? row.amplitude : undefined
  const cell = cellCopy(row, text, locale, buckets, arrows)
  return <span className="mi-brief-poster__figure" data-reading={READING_IDS[row.id] ?? row.id} data-lead={cell.change ? 'change' : 'value'} {...(amplitude ? { 'data-briefing-amplitude': READING_IDS[row.id] ?? row.id } : {})}>
    <span className="mi-brief-poster__figure-label">
      <span className="mi-brief-poster__figure-name">{rowLabel(text, row.labelKey)}{fallbackLabel(row, text)}
        {/* The index row sometimes reads a perpetual proxy: the level is not the index's own that day, and a
            reader who is not told will use a QQQ level as if it were the Nasdaq's. */}
        {'indexSource' in row && row.indexSource === 'proxy'
          ? <span className="mi-brief-poster__price-proxy" data-briefing-price-proxy="true">{text.indexProxy}</span>
          : null}
      </span>
      {/* 10Y 那一格名称后面的小字（用户 2026-11-28）：期限利差进这一格，不单占一行、不加第二行——
          加了第二行整行高度就会从 20 变成 38，与上面「纳指·美元·黄金」那一行不再是同一形态。
          它是名称的**兄弟**、并且不参与收缩：挤的时候先让名称出省略号，读者要读的 121bp 不被吃掉。 */}
      {'spreadTo2yBp' in row && row.spreadTo2yBp !== undefined
        ? <span className="mi-brief-poster__figure-spread" data-briefing-spread="true">{spreadCopy(row.spreadTo2yBp, text.rowSpreadTo2y)}</span>
        : null}
    </span>
    {/* A level is never tinted; a signed change is — the net flow is the latter, and it carries its tone
        through the same attribute the change column uses. An empty level prints nothing at all: when the
        run received no data, the sentence is the whole cell, not a dash plus a sentence. */}
    {cell.primary === '' ? null : <b data-tone={cell.primaryTone}>{cell.primary}</b>}
    {cell.band ? <small className="mi-brief-poster__figure-band" data-tone={cell.band.tone}>{cell.band.text}</small> : null}
    {cell.change ? <small className="mi-brief-poster__figure-change">
      {cell.change.window && !hideChangeWindow
        ? <span className="mi-brief-poster__figure-window">{cell.change.window}</span>
        : null}
      <b data-tone={cell.change.tone}>{`${cell.change.arrow ?? ''}${cell.change.text}`}</b>
    </small> : null}
    {cell.note ? <small>{cell.note}</small> : null}
    {amplitude ? <small className="mi-brief-poster__amplitude">{amplitudeCopy(amplitude, text)}</small> : null}
    {/* 极值标记（用户 2026-11-30 选 B，界面设计 2026-11-30 原型）：贴在这一格右缘，不插在值与变化中间。
        只有 ≥95 / ≤5 才有这个字段；样本不够或没有序列时字段缺席，这里什么都不出现。 */}
    {row.extreme ? (
      <span className="mi-brief-poster__figure-extreme mi-brief-poster__next-pill" data-briefing-extreme={row.extreme}>
        {row.extreme === 'high' ? text.rowPercentileHigh : text.rowPercentileLow}
      </span>
    ) : null}
  </span>
}

/** 三列一行：数据行册按固定三列切，行数只由读数个数决定，不由「今天哪一行有数」决定。 */
function chunk<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  const lines: T[][] = []
  for (let index = 0; index < items.length; index += size) lines.push(items.slice(index, index + size))
  return lines
}

/**
 * 利差小字：整数 bp、带符号。负号用 U+2212——同一屏里两种横线是契约里明令挡掉的。
 * 值是构建器从利率契约的价差序列直接搬来的，这里只排版、不再减一次。
 */
function spreadCopy(bp: number, template: string): string {
  const sign = bp > 0 ? '+' : bp < 0 ? '\u2212' : ''
  return template.replace('{value}', `${sign}${Math.abs(bp)}`)
}

const READING_IDS: Readonly<Record<string, string>> = Object.freeze({
  index: 'nasdaq', dxy: 'dxy', gold: 'gold', us10y: 'ust10y', stablecoin: 'stablecoin', 'fear-greed': 'fear-greed'
})

function PolicyCard({ policy, text, locale, formatTime, words, windowEnd, editionDate }: Readonly<{
  policy: NonNullable<BriefingDataGroups['policyPath']>
  locale: 'zh-CN' | 'en-US'
  text: DailyBriefingText
  formatTime: (value: string, precision?: 'minute' | 'second') => string
  words: policyGaugeWords
  windowEnd: string
  editionDate: string
}>): React.ReactElement {
  // One source for the number and the arcs: with a distribution both read the same bucket, so the card
  // cannot print 77.5% and draw 77.2°. Without one there is nothing to reconcile and the dial is two
  // segments — the event and "not the event" — which is what `residual` names.
  const released = policy.distribution ? Math.round((policy.distribution[policy.outcome as PolicyPathOutcome] ?? 0) * 1000) / 10 : undefined
  const probability = released ?? Math.round(policy.probability * 10) / 10
  const dial = { probability, outcome: policy.outcome, distribution: policy.distribution }
  const arcs = policyGaugeArcs(policyGaugeSegments(dial))
  // The event is already the number in the middle of the dial; the legend only carries the other two,
  // and a zero one is printed anyway — "维持 0.0%" is a fact, a missing line would be an omission.
  const legend = policyGaugeLegend(dial)
  const days = countdownDays(editionDate, policy.meetingDate)
  return <div className="mi-brief-poster__card mi-brief-poster__policy-card" data-briefing-policy-card="true">
    {/* The heading spans the card: the dial below it is the left column, the reading the right. */}
    <span className="mi-brief-poster__policy-title">{text.sections.policyProbability}</span>
    <span className="mi-brief-poster__policy-row">
    <span className="mi-brief-poster__policy-dial" data-briefing-policy-dial="true">
      <svg className="mi-brief-poster__policy-gauge" data-briefing-policy-gauge="true" width={POLICY_GAUGE.width} height={POLICY_GAUGE.height} viewBox={`0 0 ${POLICY_GAUGE.width} ${POLICY_GAUGE.height}`} role="img" aria-label={`${probability}%`}>
        {/* 描边写 inline，不靠外部 CSS 类（用户 2026-11-06：导出图里环没画出来——`html-to-image`
            克隆节点时不保证把样式表里的 `stroke` 带上；同一张卡的 sparkline 同理）。 */}
        <path className="mi-brief-poster__gauge-track" d={policyGaugeTrack()} fill="none" stroke={policyGaugeTrackPaint.stroke} strokeWidth={8} opacity={policyGaugeTrackPaint.opacity} vectorEffect="non-scaling-stroke" />
        {arcs.map((arc) => {
          // 类名与描边取**同一个判断结果**：页面靠类名上色，导出靠这个色值，两边不可能再分叉。
          const paint = policyGaugePaint(arc.outcome, policy.outcome)
          return <path key={arc.outcome} className={paint.className} d={arc.path} fill="none" stroke={paint.stroke} strokeWidth={8} vectorEffect="non-scaling-stroke" data-outcome={arc.outcome} data-inline-stroke="true" />
        })}
      </svg>
      {/* The ring is the number's only home: "3.4% · 加息 25bp" is wider than the dial and wrapped across
          the copy, which is how it came to be printed as two broken lines. */}
      <b className="mi-brief-poster__policy-probability" data-briefing-policy-probability="true">{probability}%</b>
    </span>
    <div className="mi-brief-poster__policy-copy" data-briefing-policy-copy="true">
      {/* Which meeting, then how much it moved and how far away that meeting is — the sheet's order. */}
      <span className="mi-brief-poster__policy-outcome" data-briefing-policy-outcome="true">{outcomeLead(policy.meetingDate, policy.outcome, text, locale)}</span>
      {/* The move on its own line; the meeting, its countdown and the target range below it. The range
          used to sit in the card's foot beside the shares, which read as one more share. */}
      <small className="mi-brief-poster__policy-change">
        {policy.probabilityChangePp !== undefined ? <b>{`${policy.probabilityChangePp > 0 ? '+' : ''}${policy.probabilityChangePp}pp`}</b> : null}
      </small>
      <small className="mi-brief-poster__policy-range-line" data-briefing-policy-range="true">
        {`${policy.meetingDate.slice(5)}${days === undefined ? '' : `${INDEX_SEPARATOR}${text.policyDaysAway.replace('{days}', String(days))}`}${INDEX_SEPARATOR}${text.sections.policyRange} ${policy.targetLower !== undefined && policy.targetUpper !== undefined ? `${policy.targetLower.toFixed(2)}–${policy.targetUpper.toFixed(2)}%` : text.sections.rangeUnavailable}`}
      </small>
    </div>
    </span>
    {/* The foot carries the remaining shares only, each with a swatch in the colour of its own arc, so a
        reader can match the line to the dial without reading a legend. */}
    {legend.length > 0 ? <span className="mi-brief-poster__policy-bottom" data-briefing-policy-outcomes="true">
      {legend.map((segment) => <span className="mi-brief-poster__policy-outcome-item" key={segment.outcome} data-outcome={segment.outcome}>
        <i aria-hidden="true" className={`mi-brief-poster__policy-swatch ${policyGaugePaint(segment.outcome, policy.outcome).className}`} />
        {shareCopy(segment, words)}
      </span>).reduce<React.ReactNode[]>((joined, node, index) => (index === 0 ? [node] : [...joined, INDEX_SEPARATOR, node]), [])}
    </span> : null}
  </div>
}

/** `12 月加息 25bp` in Chinese, `Hike 25bp in Dec` in English: the month is the meeting's own. */
function outcomeLead(meetingDate: string, outcome: string, text: DailyBriefingText, locale: 'zh-CN' | 'en-US'): string {
  const month = monthName(meetingDate, locale)
  return text.policyOutcomeLead.replace('{month}', month).replace('{outcome}', policyOutcomeLabel(outcome, text))
}

/** The reader's own month label for the meeting date; an unreadable date falls back to the lead word. */
function monthName(meetingDate: string, locale: 'zh-CN' | 'en-US'): string {
  const at = Date.parse(`${meetingDate}T12:00:00.000Z`)
  if (!Number.isFinite(at)) return ''
  return new Intl.DateTimeFormat(locale, { month: locale === 'zh-CN' ? 'numeric' : 'short', timeZone: 'UTC' }).format(at)
}

/** Whole days from the issue day to the meeting; the meeting day itself is zero, never "in 0 days". */
function countdownDays(editionDate: string, meetingDate: string): number | undefined {
  const from = Date.parse(`${editionDate}T00:00:00.000Z`)
  const to = Date.parse(`${meetingDate}T00:00:00.000Z`)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined
  const days = Math.round((to - from) / 86_400_000)
  return days >= 0 ? days : undefined
}

/** The dial's own separator: the copy is a word plus a number, so the join is punctuation, not prose. */
const INDEX_SEPARATOR = ' · '

function shareCopy(segment: Readonly<{ outcome: string; share: number }>, words: policyGaugeWords): string {
  const share = `${Math.round(segment.share * 10) / 10}%`
  // `rest` is a template in the copy that owns it ("其余 {value}"); the hold word is a bare word.
  return segment.outcome === 'other' ? words.rest.replace('{value}', share) : `${words.hold} ${share}`
}

function PriceCard({ row, text, locale, formatTime, changeArrows }: Readonly<{
  row: BriefingMarketRow
  text: DailyBriefingText
  locale: 'zh-CN' | 'en-US'
  formatTime: (value: string, precision?: 'minute' | 'second') => string
  changeArrows: changeArrowWords
}>): React.ReactElement {
  const copy = changeLedRowCopy(row, text, locale)
  /**
   * The card leads with the level, not the move: a reader who sees `↑1.23%` alone still has to ask "from
   * what". The level is the stored close; without one the card prints the dash and says why, because a
   * zero is a claim that the level was zero rather than unread.
   */
  const figures = briefRowFigures(row)
  const level = figures.level === undefined ? text.noValue : formatBriefingValue({ number: figures.level, format: 'level' }, text.noValue, locale)
  /**
   * The move beside it: arrow plus magnitude, coloured, and no window — the label already carries that.
   *
   * Where the move lives depends on the row: a price row stores its 24h percentage in `value` and keeps
   * `change` null by construction, so reading only `change` silently dropped the move from both price
   * cards while the level and the amplitude stayed. The figure that exists must be printed.
   */
  const move = copy
    ? copy.primary
    : figures.move === undefined ? '' : changeCopy(figures.move, changeArrows, text.noValue)
  // The stored curve, drawn as stored: the segments are already rebased and thinned, so the renderer
  // neither resamples nor re-anchors. No curve is an empty column with its zero line and nothing else.
  const paths = priceCurvePaths(row.curve ?? [])
  // The text column and the plot column, placed explicitly: with automatic placement the number landed
  // in the 100px plot column, on top of the chart, and the implicit second row pushed the card past its
  // 114px. Same attributes, wrong paper.
  return <div className="mi-brief-poster__card mi-brief-poster__price-card" data-tone={toneOf(row)} data-briefing-price-card={row.id}>
    <div className="mi-brief-poster__price-lead" data-briefing-price-lead="true">
      {/* 价格卡读的是币安 U 本位**永续合约**（`fapi.binance.com`、`PERPETUAL`），不是现货；同屏下面还有
          「美国比特币现货基金」那一行讲现货 ETF 资金流，不标出来读者会把两个市场当成一个。
          只有 BTC/ETH 两张卡加：纳指那张走真指数或代币化永续，它有自己的代理标记，加这句会在真指数
          那天变成假话。 */}
      <span className="mi-brief-poster__price-label">{rowLabel(text, row.labelKey)}{fallbackLabel(row, text)}{row.id === 'btc' || row.id === 'eth' ? ` · ${text.perpetualContract}` : ''}</span>
      <span className="mi-brief-poster__price-figures">
        <b className="mi-brief-poster__price-value" data-briefing-price-value={row.id}>{level}</b>
        {/* Three things, not one: the dash, the reason, and the move. A missing level does not mean the
            move is missing — taking `↑0.90%` off the screen because the close is absent hides a number we
            do have, and leaves the reader with a dash and no figures at all. */}
        {/* 没有收盘价就**不写那句话**（用户 2026-11-06 令）：值位空着，缺口只在右列说。 */}
        {move === '' ? null : <small className="mi-brief-poster__price-change" data-tone={toneOf(row)}>{move}</small>}
      </span>
    </div>
    {/* The amplitude sits on the plot, not in the text column: the left column is two lines (the label and
        the figure), and the travel is a shape beside the shape it describes. It is HTML over the plot —
        never an `svg` `<text>`, so the card's svg keeps zero text nodes. */}
    <span className="mi-brief-poster__price-plot" data-briefing-price-plot="true">
      <svg className="mi-brief-poster__price-area" data-briefing-price-area={row.id} width={PRICE_AREA.width} height={PRICE_AREA.height} viewBox={`0 0 ${PRICE_AREA.width} ${PRICE_AREA.height}`} preserveAspectRatio="none">
        <line x1="0" y1={PRICE_AREA.zeroY} x2={PRICE_AREA.width} y2={PRICE_AREA.zeroY} className="mi-brief-poster__price-zero" vectorEffect="non-scaling-stroke" />
        {paths.areas.map((area, index) => area ? <path key={`area-${index}`} d={area} className="mi-brief-poster__price-fill" fill="currentColor" opacity=".18" /> : null)}
        {paths.lines.map((line, index) => <polyline key={`line-${index}`} points={line} className="mi-brief-poster__price-line" fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" />)}
      </svg>
      {row.amplitude ? <small className="mi-brief-poster__amplitude" data-briefing-amplitude={row.id} data-side={amplitudeSide(row)}>{amplitudeCopy(row.amplitude, text)}</small> : null}
    </span>
  </div>
}

/**
 * Which side of the plot the amplitude label goes on: the one the filled area is not using.
 *
 * The fill only exists above the zero axis, so a window that rose has its ink at the top and puts the label
 * at the bottom; a window that only fell leaves the top free.
 */
function amplitudeSide(row: BriefingMarketRow): 'above' | 'below' {
  const points = (row.curve ?? []).flat()
  return points.some((point) => point.returnPercent > 0) ? 'below' : 'above'
}

function toneOf(row: BriefingMarketRow | BriefingPulseRow): 'up' | 'down' | undefined {
  const value = row.change?.value ?? row.value?.number
  if (value === undefined || value === 0) return undefined
  return value > 0 ? 'up' : 'down'
}

/** The window's travel, as the copy that owns the word spells it. */
function amplitudeCopy(amplitude: NonNullable<BriefingMarketRow['amplitude']>, text: DailyBriefingText): string {
  return text.amplitude.replace('{value}', `${Math.round(amplitude.percent * 10) / 10}%`)
}

/**
 * The card's main number: an arrow and a magnitude, or a signed zero.
 *
 * The arrow already says which way, so the number beside it carries no sign — "↑+3.5%" is the same fact
 * twice. A zero has no arrow and prints as "+0.0%", which is the one value a reader must not confuse
 * with a missing reading.
 */
function changeCopy(change: number | undefined, arrows: changeArrowWords, noValue: string): string {
  if (change === undefined) return noValue
  const arrow = changeArrowFor(change, arrows)
  const magnitude = `${Math.abs(change).toFixed(1)}%`
  if (arrow) return `${arrow}${magnitude}`
  return `${change < 0 ? '' : '+'}${magnitude}`
}

/** The last plotted point, for the "now" dot: one dot, at the end of the line, never a marker per point. */
function sparkEnd(points: string): Readonly<{ x: number; y: number }> | undefined {
  const last = points.split(' ').at(-1)
  if (!last) return undefined
  const [x, y] = last.split(',').map(Number)
  return x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined
}
