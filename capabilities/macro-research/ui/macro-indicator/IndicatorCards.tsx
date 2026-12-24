import { useEffect, useState } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { LoadingState } from '@platform/ui/components/loading'
import { helpTrigger } from '@platform/ui/components/popover'
import { ChevronLeft, ChevronRight } from 'lucide-react'

import type { MacroIndicatorCardFact, MacroIndicatorCardKey } from '@capabilities/event-watch/browser'
import { calendarDisplayDate } from '@capabilities/event-watch/ui'
// 「刚发布」的窗口只有一处定义（时钟环过去区那 3 天）：卡片这里读同一个常量，不另写一个 3。
import { clockCardGeometry, clockDayGap } from '@capabilities/event-watch/ui'
import { cellNoteFor, type CellNoteState } from './indicatorCellNotes'
import type { IndicatorCardsCalendarText, MacroIndicatorCardsText } from './types'
import { releaseCountdownFor } from './releaseCountdown'
import {
  CardWhy, chipText, countdownTag, formatValue, publishedTag, sourceLine, sourceLabelOf,
  stamp, stateLine, updatedTag
} from './indicatorCardCopy'

// 预期差那一格原从本文件导出（用例在用）：实现搬进 `indicatorCardCopy`，出口留在这里不改调用点。
export { chipText } from './indicatorCardCopy'

// 行量纲的唯一定义在数据层（分组表所在模块），这里只引用，不另立一份。
import type { MacroIndicatorRowKind } from '@capabilities/event-watch/browser'
type IndicatorRowKind = MacroIndicatorRowKind

export type IndicatorRow = Readonly<{ metricKey: MacroIndicatorCardKey; label: string; kind: IndicatorRowKind }>

export type IndicatorCardGroup = Readonly<{
  id: string
  title: string
  /** 四行，顺序即左右两卡的**逐行对齐**顺序（行位永不删、不折、不藏）。 */
  rows: readonly IndicatorRow[]
}>

/**
 * 三张关键指标卡：**每个指标一行，左「已发布」、右「下次发布」，两卡同时在场**。
 * 结构照 `2026-11-14-核心指标卡片-正常态.html` 还原：head（点 / 名 / tag / 来源）、
 * when（期次与时刻）、四行「标签 · 值 · 预期差」、卡底一句来源与口径。
 */
export function IndicatorCards(input: Readonly<{
  groups: readonly IndicatorCardGroup[]
  /** 缺席 = 这一路还没读完：卡上什么都不写，也不画「没有」。 */
  facts?: readonly MacroIndicatorCardFact[]
  unreadable?: boolean
  text: MacroIndicatorCardsText
  calendarText: IndicatorCardsCalendarText
  timeZone: string
  now: string
  resolveKey: (key: string) => string
  /** 卡头的两个箭头；由轮播容器注入，两种页共用同一组入口。 */
  nav?: React.ReactNode
}>): React.ReactElement {
  const byKey = new Map((input.facts ?? []).map((fact) => [fact.metricKey, fact]))
  return (
    <div className="mk-strip">
      {input.groups.map((group) => (
        <Carousel key={group.id} group={group} byKey={byKey} {...input} />
      ))}
    </div>
  )
}

type CardInput = Readonly<{
  group: IndicatorCardGroup
  byKey: ReadonlyMap<string, MacroIndicatorCardFact>
  facts?: readonly MacroIndicatorCardFact[]
  unreadable?: boolean
  text: MacroIndicatorCardsText
  calendarText: IndicatorCardsCalendarText
  timeZone: string
  now: string
  resolveKey: (key: string) => string
  /** 卡头的两个箭头；由轮播容器注入，两页共用同一组入口。 */
  nav?: React.ReactNode
}>


/**
 * 上一期那页有没有可看的东西：**有值，或有缺值原因**（会显示成「无此数据」/「未提供」）。
 * 四格全是「待发布」或什么都没有时，这一页没有任何内容可看。
 */
function pastHasDataIn(input: CardInput): boolean {
  return input.group.rows.some((row) => {
    const fact = input.byKey.get(row.metricKey)
    return fact?.state === 'provided' || fact?.gap?.missing !== undefined
  })
}

/**
 * 距最近一次发布几天：按**显示时区的日期差**算，与时钟环过去区同一把尺子（`clockDayGap`）。
 * 读不出日期就不当「刚发布」——宁可不抢默认，也不拿一个算不出的天数去抢。
 */
function daysSinceLatestRelease(input: CardInput): number | undefined {
  const released = input.group.rows
    .map((row) => input.byKey.get(row.metricKey)?.releasedAt)
    .filter((at): at is string => at !== undefined)
    .sort().at(-1)
  if (released === undefined) return undefined
  const days = clockDayGap(calendarDisplayDate(released, input.timeZone), calendarDisplayDate(input.now, input.timeZone))
  return Number.isNaN(days) ? undefined : days
}

/**
 * 这一期是不是「盘未开」：四行全都没有预期，而且**没有任何一格是读不到**、整次读取也没失败。
 * 两处共用这一份判据：默认页（用户 2026-11-26）与右页那句「本期暂无预期（盘未开）」。
 */
function noMarketExpectations(input: CardInput): boolean {
  if (input.facts === undefined || input.unreadable === true) return false
  return input.group.rows.every((row) => {
    const next = input.byKey.get(row.metricKey)?.next
    return next?.expected === undefined && next?.expectedState !== 'unreadable'
  })
}

/**
 * 一个指标一个卡位、卡里两页：**已发布**（左）与**下次发布**（右）。
 *
 * 四个切换入口都有：卡头两个真实箭头、卡下两个圆点、焦点在卡上时的键盘左右键、
 * 以及浏览器的横向滚动手势（不作为唯一入口——桌面用户不一定有触控板）。
 * 两页各 4 行、卡高固定，切换只换内容，行位不变。
 */
function Carousel(input: CardInput): React.ReactElement {
  const { group, text } = input
  /**
   * 默认页（用户 2026-11-26）：**盘口都没开的时候，默认开刚发布那页**。
   *
   * 原来写死「默认打开未来那页」，于是这一期没有盘（「本期暂无预期（盘未开）」）时，
   * 卡片一打开就是一张空页，读者要自己往左翻才看到刚发布的四个数。
   *
   * 判据与右页那句「盘未开」是同一条（`noMarketExpectations`），不在两处各写一份。
   * 旧行为（有预期，或已发布那页没数）仍是打开下一期——只有这一个例外。
   */
  const loaded = input.facts !== undefined
  const [page, setPage] = useState<'past' | 'next' | undefined>(undefined)
  /**
   * 还要是「刚发布」：盘口连着几周不开时，三周前那一页不是刚发布、是旧页——不许它抢默认。
   * 「3 天」不新造：与时钟环过去区同一个常量、**同一个比较符**（`daysSince < pastHoldDays`）。
   * 环上 25 号发布 → 25/26/27 挂过去区、28 号切走；这里也必须 28 号就回到下一期，
   * 否则会出现「环上已经切到 12-23、卡片还停在 11-25」——同一个 3 天两种读法。
   */
  const daysSinceLatest = daysSinceLatestRelease(input)
  const recentlyReleased = daysSinceLatest !== undefined &&
    daysSinceLatest >= 0 && daysSinceLatest < clockCardGeometry.pastHoldDays
  const pastHasData = pastHasDataIn(input)
  /**
   * 未来态有没有「未来信息」：下一期排期、下一期预期或预期读失败。
   * 前值（最新一期实际值）是过去的数据，不算未来态有内容——未来态只有前值、没有排期和预期时，
   * 仍按用户 2026-12-25 的口径退回离现在最近的过去态，不摆「暂无排期」的空页。
   */
  const nextHasSchedule = group.rows.some((row) => input.byKey.get(row.metricKey)?.next !== undefined)
  const futureHasContent = nextHasSchedule || group.rows.some((row) => {
    const next = input.byKey.get(row.metricKey)?.next
    return next?.expected !== undefined || next?.expectedState === 'unreadable'
  })
  const onlyPast = loaded && !futureHasContent && pastHasData
  const pastIsTheDefault = loaded && (onlyPast || (noMarketExpectations(input) && pastHasData && recentlyReleased))
  /**
   * **只定一次**（用户 2026-11-26）：数据到了才定，定了就不再自动改——
   * 读者自己翻过去之后，数据刷新也不许把他翻的那页抢回来。
   */
  useEffect(() => {
    if (page !== undefined || !loaded) return
    setPage(pastIsTheDefault ? 'past' : 'next')
  }, [page, loaded, pastIsTheDefault])
  // 定下来之前先按判据画同一页：数据到位那一帧不会先闪一下另一页。
  const shownPage = onlyPast ? 'past' : (page ?? (pastIsTheDefault ? 'past' : 'next'))
  const move = (next: 'past' | 'next'): void => setPage(next)
  /**
   * **上一期那张卡有没有数据**决定能不能翻过去（用户 2026-11-19）：
   * 四行一个数都没有 → 箭头**禁用**（位置不跳，也不弹错误）；只要有一行有数 → 可点。
   *
   * 不按「整体有没有可翻的期次」判：那是另一件事，而且会多出「箭头不渲染」这第三种形态。
   */
  /**
   * 只有一页（没有未来排期）时不摆翻页入口；有排期时右箭头**始终可点**——
   * 未来页即便没有预期也还有「下次发布 period · date」，不能因为缺预期就翻不过去。
   */
  const nav = onlyPast ? undefined : (
    <span className="mk-nav">
      <IconButton ariaLabelKey="mk.carousel.prev" icon={ChevronLeft} size="sm" variant="plain"
        resolveText={input.resolveKey} disabled={!pastHasData} onSelect={() => move('past')} />
      <IconButton ariaLabelKey="mk.carousel.next" icon={ChevronRight} size="sm" variant="plain"
        resolveText={input.resolveKey} onSelect={() => move('next')} />
    </span>
  )
  return (
    <div className="mk-carousel" data-pair={group.id} role="group" tabIndex={0}
      aria-label={group.title}
      onKeyDown={(event) => {
        // 只处理左右键；不拦其它键，输入框里的左右键仍归输入框。
        if (event.key === 'ArrowLeft') { event.preventDefault(); if (!onlyPast && pastHasData) move('past') }
        if (event.key === 'ArrowRight') { event.preventDefault(); if (!onlyPast) move('next') }
      }}>
      {/* 一刻只挂一页：屏幕阅读器不该把看不见的那页也读一遍。 */}
      {shownPage === 'past'
        ? <PastCard {...input} nav={nav} />
        : <NextCard {...input} nav={nav} />}
    </div>
  )
}

/** 左卡：这一期已发布的值 + 预期差。超过 3 天不挂 tag，整卡降权。 */
function PastCard(input: CardInput): React.ReactElement {
  const { group, byKey, text, calendarText, timeZone, unreadable, resolveKey, now } = input
  const facts = group.rows.map((row) => byKey.get(row.metricKey))
  const lead = facts.find((fact) => fact !== undefined)
  // 两个时间不是一件事：`releasedAt` 是「那次发布发生了」，`seriesObservedAt` 是「我们看到这个数」。
  // 有发布日才说「刚发布 / 昨天发布」；只有观测日就说「更新于 MM-DD」——日历上并没有那场发布。
  const tag = publishedTag(lead, text, now) ?? updatedTag(lead, text, timeZone)
  const loaded = input.facts !== undefined
  return (
    <article className="mk-card mk-card--past" data-card="released">
      <div className="mk-card__head">
        <span className="mk-dot" />
        <h4>{group.title}</h4>
        {tag === undefined ? null : <span className="mk-tag mk-tag--past">{tag}</span>}
        {input.nav}
        <span className="mk-src">{sourceLabelOf(lead, calendarText, text)}</span>
      </div>
      <div className="mk-when">
        {loaded && lead?.period !== undefined && lead.releasedAt !== undefined
          ? text.cardFace.whenPublished.replace('{period}', lead.period).replace('{time}', stamp(lead.releasedAt, timeZone))
          : ''}
        {/* state-ternary: reviewed —— 这一处**加**一颗 ⓘ、不藏内容；而且这三态无法由数据反推
            （`missing-current` 与 `not-recorded` 都没有当期值，但前者是「已发布、当期缺」，后者是
            「我们没记」），同值不同义，必须读契约里的 state（产品 41 号文的四态口径）。 */}
        {lead?.state === 'missing-current' ? <CardWhy resolveKey={resolveKey} /> : null}
      </div>
      <div className="mk-rows">
        {group.rows.map((row) => <ReleasedRow key={row.metricKey} row={row} fact={byKey.get(row.metricKey)}
          text={text} unreadable={unreadable} loaded={loaded} />)}
      </div>
      <div className="mk-card__foot">
        <span>{sourceLine(lead, text, calendarText, timeZone)}</span>
      </div>
    </article>
  )
}

function ReleasedRow(input: Readonly<{
  row: IndicatorRow
  fact: MacroIndicatorCardFact | undefined
  text: MacroIndicatorCardsText
  unreadable?: boolean
  loaded: boolean
}>): React.ReactElement {
  const { row, fact, text, unreadable, loaded } = input
  const value = unreadable || !loaded ? undefined : fact?.state === 'provided' ? fact.value : undefined
  const missing = loaded && !unreadable && value === undefined
  const chip = chipText(fact, row, text)
  /**
   * 四种「这一格没有数」**不许互相冒充**（产品 41 号文）：
   * - 读失败 → 「读取失败」+ ⓘ 一句（不是「未提供」）；
   * - 还没读完 → 什么都不写；
   * - 待发布（排期在未来）→ 「待发布」，不挂 ⓘ；
   * - 已发布但没有值 → 「无此数据」（ⓘ 用库里那句依据）/「未提供」（ⓘ 固定一句）。
   */
  const gap = fact?.gap
  // 说明句的**取值**住在 `indicatorCellNotes`（句子仍然只经 ⓘ 出现；见那里的注释）。
  const cell: { text: string; noteState?: CellNoteState; noteBasis?: string; state?: string } =
    unreadable ? { text: text.cardStates.readFailed, state: 'read-failed', noteState: 'read-failed' }
      : !loaded ? { text: '' }
        : value !== undefined ? { text: formatValue(value, row.kind) }
          : gap?.pending !== undefined ? { text: text.cardStates.scheduled, state: 'scheduled' }
            : gap?.missing?.reason === 'structural-no-source'
              ? { text: text.cardStates.noSuchData, state: 'no-such-data', noteState: 'no-such-data',
                ...(gap.missing.basis === undefined ? {} : { noteBasis: gap.missing.basis }) }
              : gap?.missing?.reason === 'source-no-value'
                ? { text: text.cardStates.notAvailable, state: 'source-no-value', noteState: 'source-no-value' }
                : { text: text.cardStates.notAvailable }
  return (
    <div className="mk-vrow">
      <dt>{row.label}</dt>
      {/* state-ternary: reviewed —— 这里只摊开一个 HTML 属性（给样式与用例读的钩子），
          不决定任何内容画不画：文字由 cell.text/cell.noteState 控制，与这个属性无关。 */}
      <dd {...(missing ? { 'data-na': 'true' } : {})}
        {...(cell.state === undefined ? {} : { 'data-cell-state': cell.state })}>
        {cell.noteState === undefined ? cell.text : <span className="mk-vrow__gap">
          {cell.text}{helpTrigger({ text: cellNoteFor(cell.noteState, text, cell.noteBasis) })}
        </span>}
      </dd>
      <span className="mk-chipwrap">{chip === undefined ? null : <span className={`mk-chip mk-chip--${chip.tone}`}>{chip.label}</span>}</span>
    </div>
  )
}

/** 右卡：下一期同一批码的预期；**行位与左卡逐行对齐**，缺就写「暂无预期」。 */
function NextCard(input: CardInput): React.ReactElement {
  const { group, byKey, text, calendarText, timeZone, now } = input
  const facts = group.rows.map((row) => byKey.get(row.metricKey))
  const lead = facts.find((fact) => fact !== undefined)
  const next = lead?.next
  const tag = next === undefined ? undefined : countdownTag(next, text, now, timeZone)
  const loaded = input.facts !== undefined
  const rows = group.rows.map((row) => ({ row, fact: byKey.get(row.metricKey) }))
  // 三种「这一格没有数」**不许互相冒充**：
  // - 还没读完（`facts` 缺席）→ 什么都不写；
  // - 整次读取失败 → 「暂时读不到」；
  // - 读到了、这一期确实没预期 → 逐行写「暂无预期」，同时**仍显示前值**，不再把整页折成一句空话。
  const unreadable = input.unreadable === true
  const market = rows.some((entry) => entry.fact?.next?.expected?.provenance === 'market-implied')
  const survey = rows.some((entry) => entry.fact?.next?.surveyExpected !== undefined)
  const volume = rows.map((entry) => entry.fact?.next?.expected?.marketVolume).find((entry) => entry !== undefined)
  const observedAt = rows.map((entry) => entry.fact?.next?.expected?.asOf)
    .filter((entry): entry is string => entry !== undefined).sort().pop()
  return (
    <article className="mk-card mk-card--next" data-card="upcoming">
      <div className="mk-card__head">
        <span className="mk-dot" />
        <h4>{group.title}</h4>
        {tag === undefined ? null : <span className="mk-tag" data-tier={tag.tier}>{tag.label}</span>}
        {input.nav}
        <span className="mk-src">{sourceLabelOf(lead, calendarText, text)}</span>
      </div>
      <div className="mk-when">
        {!loaded ? ''
          : next === undefined
            ? text.cardFace.noSchedule
            : text.cardFace.whenNext.replace('{period}', next.period)
              .replace('{date}', calendarDisplayDate(next.releaseAt, timeZone).slice(5))}
      </div>
      {unreadable
        ? <div className="mk-card__empty">{text.cardStates.readFailed}</div>
        : !loaded
          ? <div className="mk-card__empty"><LoadingState label={text.cardFace.loading} minHeight={0} /></div>
          : <div className="mk-rows">
            {rows.map((entry) => {
              const surveyExpected = entry.fact?.next?.surveyExpected
              const marketExpected = entry.fact?.next?.expected?.provenance === 'market-implied'
                ? entry.fact.next.expected : undefined
              const noExpected = surveyExpected === undefined && entry.fact?.next?.expected === undefined
              return (
                <div className="mk-vrow mk-vrow--next" key={entry.row.metricKey}>
                  <dt>{entry.row.label}</dt>
                  <dd className="mk-vrow__expect" {...(noExpected ? { 'data-na': 'true' } : {})}>
                    {surveyExpected === undefined
                      ? (
                        <span className="mk-vrow__line">
                          {entry.fact?.next?.expected === undefined
                            ? expectedValueCell(entry.fact, entry.row, text)
                            : <><span className="mk-vrow__lbl">{text.cardFace.expectedLabel}</span>{expectedValueCell(entry.fact, entry.row, text)}</>}
                        </span>
                      )
                      : (
                        <span className="mk-vrow__line">
                          <span className="mk-vrow__lbl">{text.cardFace.expectedLabel}</span>
                          <span className="mk-vrow__main">{formatValue(surveyExpected.value, entry.row.kind)}</span>
                        </span>
                      )}
                    {surveyExpected !== undefined && marketExpected !== undefined
                      ? <span className="mk-vrow__line mk-vrow__line--sub">
                        <span className="mk-vrow__lbl">{text.cardFace.marketLabel}</span>{expectedValueCell(entry.fact, entry.row, text)}
                      </span>
                      : null}
                  </dd>
                  <span className="mk-chipwrap mk-chipwrap--prev">
                    <span className="mk-vrow__lbl">{text.cardFace.previousLabel}</span>
                    <span className="mk-vrow__prev">{previousValueText(entry.fact, entry.row, text)}</span>
                  </span>
                </div>
              )
            })}
          </div>}
      <div className="mk-card__foot">
        {unreadable || !loaded
          ? null
          : <span>{stateLine({ rows, text, timeZone, market, survey, volume, observedAt })}</span>}
      </div>
    </article>
  )
}

/** 未来态的「前值」：最新一期已发布的实际值；没有就写未提供（不拿上一期或预期顶）。 */
function previousValueText(fact: MacroIndicatorCardFact | undefined, row: IndicatorRow,
  text: MacroIndicatorCardsText): string {
  return fact?.state === 'provided' && fact.value !== undefined
    ? formatValue(fact.value, row.kind) : text.cardStates.notAvailable
}

/**
 * 右卡一整行的内容：有预期写值（盘口那档带「约」），读不到写「暂时读不到」，确实没盘才写「暂无预期」。
 *
 * **有核对过的盘口地址时，数字本身就是链接**（用户 2026-11-27）：点开进这一格的盘口。
 * 形态与国债那九行统一——不加下划线、不加箭头、不另上链接色；可点的反馈只有「悬停变亮」
 * 与键盘焦点环，都在 CSS 里。地址只从读数来（`next.expected.marketUrl`，源核对通过才有）：
 * 没有这一位就是纯数字，**绝不按名字拼一个**，也不留「点了没反应」的假控件。
 */
function expectedValueCell(fact: MacroIndicatorCardFact | undefined, row: IndicatorRow,
  text: MacroIndicatorCardsText): React.ReactNode {
  const expected = fact?.next?.expected
  // 「读失败 / 盘在但成交量读不出」不属于「这一期没有盘」：两者画成同一句，读者分不出该不该等。
  if (expected === undefined && fact?.next?.expectedState === 'unreadable') return text.cardStates.readFailed
  if (expected === undefined) return text.cardFace.expectedMissing
  const value = expected.provenance === 'market-implied'
    ? text.cardFace.approx.replace('{value}', formatValue(expected.value, row.kind))
    : formatValue(expected.value, row.kind)
  const url = expected.marketUrl
  if (url === undefined || url === '') return value
  return <a className="mk-vrow__link" href={url} target="_blank" rel="noreferrer"
    aria-label={text.cardFace.marketLinkAria.replace('{name}', row.label).replace('{value}', value)}>{value}</a>
}

/**
 * 右卡底部那一行：有盘写成交量与观测（并注明是发布前取的），有值没盘写状态与观测，
 * 都没有就写「暂无预期」——三种情形读者要能分开。
 */
