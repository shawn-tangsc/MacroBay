// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { IndicatorCards, chipText, type IndicatorCardGroup } from './IndicatorCards'
import { macroIndicatorDrawerText } from './macroIndicatorDrawerText'
import { productText } from '../../shared/i18n/productText'
import type { MacroIndicatorCardFact } from '../../../service/intelligence/macro-calendar/macroIndicatorCardFacts'

/**
 * 三张卡「这一格没有数」的三种状态**不许互相冒充**（用户 2026-11-14 报「三张卡一转眼全空了」）：
 *
 * - 还没读完（`facts` 缺席）→ 等待态，不写任何结论；
 * - 整次读取失败（`unreadable`）→ 「暂时读不到」；
 * - 读到了、这一期确实没盘 → 「本期暂无预期（盘未开）」。
 *
 * 之前四行全缺一律画成最后那句：市场明明开着，卡上说「盘未开」。这一屏是那句错的唯一判据。
 */
const text = macroIndicatorDrawerText['zh-CN']
const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar

const groups: readonly IndicatorCardGroup[] = [
  {
    id: 'cpi',
    title: 'CPI 年率',
    rows: [
      { metricKey: 'US.CPI.NSA.YOY', label: text.cardRows.yoy, kind: 'yoy' },
      { metricKey: 'US.CPI.SA.MOM', label: text.cardRows.mom, kind: 'mom' }
    ]
  }
]

const releaseAt = '2026-12-10T13:30:00.000Z'

/** 两行都排上了下一期，但都没有预期：这是「确实没盘」那一档。 */
const closedMarket: readonly MacroIndicatorCardFact[] = [
  { metricKey: 'US.CPI.NSA.YOY', state: 'missing-current', period: '2026-10', releasedAt: '2026-11-10T13:30:00.000Z', previousAsPublished: 3.7, unit: 'percent', next: { period: '2026-11', releaseAt, timePrecision: 'minute', expectedState: 'no-market' } },
  { metricKey: 'US.CPI.SA.MOM', state: 'missing-current', period: '2026-10', releasedAt: '2026-11-10T13:30:00.000Z', previousAsPublished: 0.1, unit: 'percent', next: { period: '2026-11', releaseAt, timePrecision: 'minute', expectedState: 'no-market' } }
]

/** 同样没有预期，但原因是**读失败**：不许画成「盘未开」。 */
const unreadableRow: readonly MacroIndicatorCardFact[] = [
  closedMarket[0]!,
  { ...closedMarket[1]!, next: { period: '2026-11', releaseAt, timePrecision: 'minute' as const, expectedState: 'unreadable' as const } }
]

let root: Root | undefined
let host: HTMLDivElement | undefined

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
})

async function renderCards(input: Readonly<{
  facts?: readonly MacroIndicatorCardFact[]
  unreadable?: boolean
  now?: string
}>): Promise<string> {
  await act(async () => {
    root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone="Asia/Shanghai">
      <IndicatorCards groups={groups}
        {...(input.facts === undefined ? {} : { facts: input.facts })}
        {...(input.unreadable === true ? { unreadable: true } : {})}
        text={text} calendarText={calendarText} timeZone="Asia/Shanghai"
        now={input.now ?? '2026-11-14T00:00:00.000Z'} resolveKey={() => ''} />
    </ShellTimeZoneProvider></ShellLanguageProvider>)
  })
  return document.body.querySelector('[data-card="upcoming"]')?.textContent ?? ''
}

describe('card expectations: unreadable is not the same as no market', () => {
  it('says 读取失败 when the whole read failed, never 盘未开', async () => {
    const card = await renderCards({ unreadable: true })
    expect(card).toContain('读取失败')
    expect(card).not.toContain('盘未开')
  })

  it('keeps an unreadable row distinct from a row whose market is really closed', async () => {
    const card = await renderCards({ facts: unreadableRow })
    // 读不到的那一行写「读取失败」，另一行才是「暂无预期」；整页不折叠成一句「盘未开」。
    expect(card).toContain('读取失败')
    expect(card).toContain('暂无预期')
    expect(card).not.toContain('本期暂无预期（盘未开）')
  })

  it('still writes 盘未开 when the read succeeded and this period really has no market', async () => {
    const card = await renderCards({ facts: closedMarket })
    expect(card).toContain('本期暂无预期（盘未开）')
    expect(card).not.toContain('读取失败')
  })

  it('writes no verdict at all while the read is still in flight', async () => {
    const card = await renderCards({})
    expect(card).not.toContain('盘未开')
    expect(card).not.toContain('读取失败')
    // 等待态走统一的 LoadingState，不写「暂无」这类结论句。
    expect(document.body.querySelector('[class*="loading"]')).not.toBeNull()
  })
})

/**
 * 发布日与观测日是两件事（Chief 2026-11-14）：
 * - **发布日**回答「那次发布什么时候发生」→ 走「刚发布 / 昨天发布 / N 天前」；
 * - **观测日**只回答「我们什么时候看到这个数」→ 写「更新于 MM-DD」，**不许出现「发布」**。
 *
 * 混用会让读者以为那天有一场发布，而日历上根本没有——这条是那件事的唯一判据。
 */
describe('released page: 发布 and 更新于 are two different sentences', () => {
  /** 切到已发布页：点卡头那颗真按钮，不走手势。 */
  async function renderReleased(facts: readonly MacroIndicatorCardFact[]): Promise<string> {
    await renderCards({ facts })
    const nav = document.body.querySelectorAll<HTMLButtonElement>('[data-card="upcoming"] .mk-nav button')
    await act(async () => { nav[0]?.click() })
    return document.body.querySelector('[data-card="released"]')?.textContent ?? ''
  }

  /** 官方序列给了数、日历库里没有那场发布：只有观测日。 */
  const observedOnly: readonly MacroIndicatorCardFact[] = [
    { metricKey: 'US.CPI.NSA.YOY', state: 'provided', period: '2026-09', seriesObservedAt: '2026-09-26T00:00:00.000Z', value: 3.7, unit: 'percent', previousAsPublished: 3.4 },
    { metricKey: 'US.CPI.SA.MOM', state: 'provided', period: '2026-09', seriesObservedAt: '2026-09-26T00:00:00.000Z', value: 0.3, unit: 'percent' }
  ]

  /** 真有一场发布：两个时间都有，发布日在前。 */
  const released: readonly MacroIndicatorCardFact[] = [
    { metricKey: 'US.CPI.NSA.YOY', state: 'provided', period: '2026-09', releasedAt: '2026-09-26T12:30:00.000Z', seriesObservedAt: '2026-10-01T00:00:00.000Z', value: 3.7, unit: 'percent', previousAsPublished: 3.4 },
    { metricKey: 'US.CPI.SA.MOM', state: 'provided', period: '2026-09', releasedAt: '2026-09-26T12:30:00.000Z', value: 0.3, unit: 'percent' }
  ]

  it('says 更新于 with the observation date when there is no release at all', async () => {
    const card = await renderReleased(observedOnly)
    expect(card).toContain('更新于 09-26')
    // 那天没有一场发布：整个卡面一个字都不许提「发布」。
    expect(card).not.toContain('发布')
  })

  it('keeps the release wording when there really was a release', async () => {
    const card = await renderReleased(released)
    expect(card).toContain('发布')
    expect(card).not.toContain('更新于')
  })
})

/**
 * 四种「这一格没有数」不许互相冒充（产品 41 号文，Chief 2026-11-19）：
 * 待发布 / 无此数据 / 未提供 / 读取失败——其中「读取失败」已在上面那一组盯着。
 * 再从「上一期」这一页验：它才是读者看数的那一页。
 */
describe('released page: four reasons a cell can have no number', () => {
  const at = '2026-10-30T12:30:00.000Z'
  /**
   * 第一行**有值**：上一期整页有数，箭头才翻得动——否则按用户规则箭头是禁用的，
   * 这一页根本看不见（那正是 PCE 那张卡现在的状态）。被测的那一格挂在第二行。
   */
  const gapFacts = (gap: MacroIndicatorCardFact['gap']): readonly MacroIndicatorCardFact[] => [
    { metricKey: 'US.CPI.NSA.YOY', state: 'provided', period: '2026-10', releasedAt: at, value: 3.7, unit: 'percent' },
    { metricKey: 'US.CPI.SA.MOM', state: 'missing-current', period: '2026-10', releasedAt: at, gap }
  ]

  /** 切到「上一期」那页；上一期有数才翻得动，所以夹具里带一条有值的。 */
  async function renderPastRow(facts: readonly MacroIndicatorCardFact[]): Promise<HTMLElement> {
    await renderCards({ facts })
    const prev = document.body.querySelectorAll<HTMLButtonElement>('[data-card="upcoming"] .mk-nav button')[0]!
    await act(async () => { prev.click() })
    return document.body.querySelector('[data-card="released"]') as HTMLElement
  }

  it('writes 待发布 for a period that is not due yet', async () => {
    const card = await renderPastRow(gapFacts({ pending: { period: '2026-10', releaseAt: '2026-11-25T13:30:00.000Z' } }))
    expect(card.textContent).toContain('待发布')
    // 有值那一行照常给数：一个状态只影响它自己那一格。
    expect(card.textContent).toContain('3.7')
  })

  it('writes 无此数据 with the basis in the ⓘ for structural-no-source', async () => {
    const card = await renderPastRow(gapFacts({ missing: { reason: 'structural-no-source', basis: '2025-10 的 CPI 从未发布' } }))
    expect(card.textContent).toContain('无此数据')
    // ⓘ 的正文在浮层里，DOM 必到的是那颗按钮与它的读屏名（依据来自库里的那句）。
    expect(card.querySelector('[data-cell-state="no-such-data"] button')).not.toBeNull()
  })

  it('writes 未提供 with its own ⓘ for source-no-value', async () => {
    const card = await renderPastRow(gapFacts({ missing: { reason: 'source-no-value' } }))
    expect(card.textContent).toContain('未提供')
    expect(card.querySelector('[data-cell-state="source-no-value"] button')).not.toBeNull()
  })

  it('keeps two states apart on the same card', async () => {
    await renderCards({ facts: [
      { metricKey: 'US.CPI.NSA.YOY', state: 'provided', period: '2026-09', releasedAt: at, value: 3.7, unit: 'percent' },
      { metricKey: 'US.CPI.SA.MOM', state: 'missing-current', period: '2026-09', releasedAt: at,
        gap: { missing: { reason: 'structural-no-source', basis: '分母不存在' } } }
    ] })
    const prev = document.body.querySelectorAll<HTMLButtonElement>('[data-card="upcoming"] .mk-nav button')[0]!
    await act(async () => { prev.click() })
    const card = document.body.querySelector('[data-card="released"]') as HTMLElement
    expect(card.textContent).toContain('3.7')
    expect(card.textContent).toContain('无此数据')
  })
})

/**
 * 翻页箭头（用户 2026-11-19）：「上一期那张卡里一个数据都没有，不可翻」——
 * 判据是上一期整页有没有值，不是「整体有没有可翻的期次」，也不是「箭头不渲染」。
 */
describe('paging: the previous period is off limits when it has no data at all', () => {
  const at = '2026-10-30T12:30:00.000Z'

  it('can go back when the previous period has at least one number', async () => {
    await renderCards({ facts: [
      { metricKey: 'US.CPI.NSA.YOY', state: 'provided', period: '2026-09', releasedAt: at, value: 3.7, unit: 'percent' },
      { metricKey: 'US.CPI.SA.MOM', state: 'missing-current', period: '2026-09', releasedAt: at }
    ] })
    const prev = document.body.querySelectorAll<HTMLButtonElement>('[data-card="upcoming"] .mk-nav button')[0]!
    expect(prev.disabled).toBe(false)
    await act(async () => { prev.click() })
    expect(document.body.querySelector('[data-card="released"]')?.textContent).toContain('3.7')
  })

  it('still lets the reader back in when the only content is a stated reason', async () => {
    // 「无此数据」本身是可看的内容（告诉读者这一期为什么没有），与四格全空的「未提供」不同。
    await renderCards({ facts: [
      { metricKey: 'US.CPI.NSA.YOY', state: 'missing-current', period: '2026-10', releasedAt: at,
        gap: { missing: { reason: 'structural-no-source', basis: '基期不存在' } } },
      { metricKey: 'US.CPI.SA.MOM', state: 'missing-current', period: '2026-10', releasedAt: at }
    ] })
    const prev = document.body.querySelectorAll<HTMLButtonElement>('[data-card="upcoming"] .mk-nav button')[0]!
    expect(prev.disabled).toBe(false)
  })

  it('disables the arrow when the previous period has no value at all', async () => {
    await renderCards({ facts: [
      { metricKey: 'US.CPI.NSA.YOY', state: 'missing-current', period: '2026-10', releasedAt: at },
      { metricKey: 'US.CPI.SA.MOM', state: 'missing-current', period: '2026-10', releasedAt: at }
    ] })
    const prev = document.body.querySelectorAll<HTMLButtonElement>('[data-card="upcoming"] .mk-nav button')[0]!
    expect(prev.disabled).toBe(true)
    // 位置不跳：点了仍是「下一期」那页，不弹错误。
    await act(async () => { prev.click() })
    expect(document.body.querySelector('[data-card="upcoming"]')).not.toBeNull()
    expect(document.body.textContent).not.toContain('读取失败')
  })
})

/**
 * 默认页（用户 2026-11-26）：**盘口都没开的时候，卡片默认开刚发布那页**。
 * 原来写死「默认打开未来那页」，于是一打开就是「本期暂无预期（盘未开）」这张空页，
 * 刚发布的四个数要读者自己往左翻。只有这一个例外：有预期、或已发布页没数，仍开下一期。
 */
describe('the default page follows whether this period has a market', () => {
  /** 发布日必须落在 3 天窗口内（`now` 是 11-14），否则就是三周前的旧页，不抢默认。 */
  const at = '2026-11-13T13:30:00.000Z'
  /** 这一期四个数都有；下一期排上了但一个盘都没开。 */
  const releasedNoMarket: readonly MacroIndicatorCardFact[] = [
    { metricKey: 'US.CPI.NSA.YOY', state: 'provided', period: '2026-10', releasedAt: at, value: 3.8, unit: 'percent',
      next: { period: '2026-11', releaseAt, timePrecision: 'minute', expectedState: 'no-market' } },
    { metricKey: 'US.CPI.SA.MOM', state: 'provided', period: '2026-10', releasedAt: at, value: 0.3, unit: 'percent',
      next: { period: '2026-11', releaseAt, timePrecision: 'minute', expectedState: 'no-market' } }
  ]
  /** 同样没开市，但下一期有预期：不是这个例外，仍开下一期。 */
  const releasedWithMarket: readonly MacroIndicatorCardFact[] = [
    { ...releasedNoMarket[0]!, next: { period: '2026-11', releaseAt, timePrecision: 'minute',
      expected: { value: 3.2, asOf: at, provenance: 'market-implied' as const } } },
    releasedNoMarket[1]!
  ]

  it('opens the released page when this period has no market and the release has numbers', async () => {
    await renderCards({ facts: releasedNoMarket })
    expect(document.body.querySelector('[data-card="released"]')?.textContent).toContain('3.8')
    expect(document.body.querySelector('[data-card="upcoming"]')).toBeNull()
  })

  it('still opens the next-release page when there is an expectation', async () => {
    await renderCards({ facts: releasedWithMarket })
    expect(document.body.querySelector('[data-card="upcoming"]')).not.toBeNull()
    expect(document.body.querySelector('[data-card="released"]')).toBeNull()
  })

  it('never steals back the page the reader picked, even when data refreshes', async () => {
    await renderCards({ facts: releasedNoMarket })
    const nextArrow = document.body.querySelectorAll<HTMLButtonElement>('[data-card="released"] .mk-nav button')[1]!
    await act(async () => { nextArrow.click() })
    expect(document.body.querySelector('[data-card="upcoming"]')).not.toBeNull()
    // 同一批数据再渲染一次（宿主刷新）：仍停在读者选的那页。
    await renderCards({ facts: releasedNoMarket })
    expect(document.body.querySelector('[data-card="upcoming"]')).not.toBeNull()
    expect(document.body.querySelector('[data-card="released"]')).toBeNull()
  })

  /**
   * 边界与时钟环**同一天同一判据**（产品 2026-11-26 定）：11-25 发布 → 25/26/27 首屏是已发布页，
   * 28 号（`daysSince = 3`）起回到下次发布页——与 `clockCardModel.test` 里那条环上用例同一组日期，
   * 哪天有人改了这个常量或比较符，两处一起红，不会只红一边。
   */
  it('hands the default back to the next release on the same day the ring does', async () => {
    const releasedOn25 = releasedNoMarket.map((fact) => ({ ...fact, releasedAt: '2026-11-25T13:30:00.000Z' }))
    for (const now of ['2026-11-25T00:00:00.000Z', '2026-11-26T00:00:00.000Z', '2026-11-27T00:00:00.000Z']) {
      await renderCards({ facts: releasedOn25, now })
      expect(document.body.querySelector('[data-card="released"]'), `${now} 仍应是已发布页`).not.toBeNull()
    }
    // 换一棵新的组件树：默认页「只定一次」，同一棵树里换 now 不会再定第二次（那正是要保的行为）。
    await act(async () => root?.unmount())
    root = createRoot(host!)
    await renderCards({ facts: releasedOn25, now: '2026-11-28T00:00:00.000Z' })
    expect(document.body.querySelector('[data-card="upcoming"]')).not.toBeNull()
    expect(document.body.querySelector('[data-card="released"]')).toBeNull()
  })

  it('leaves an old page alone once the release is more than three days back', async () => {
    // 同一个盘未开的夹具，只把发布日挪到 4 天前（11-10）：旧页不许冒充「刚发布」。
    const stale = releasedNoMarket.map((fact) => ({ ...fact, releasedAt: '2026-11-10T13:30:00.000Z' }))
    await renderCards({ facts: stale })
    expect(document.body.querySelector('[data-card="upcoming"]')).not.toBeNull()
    expect(document.body.querySelector('[data-card="released"]')).toBeNull()
  })

  it('does not jump before the data has arrived', async () => {
    // 还没读完：先画等待态（下一期那页的加载态），不抢先切到已发布页。
    await renderCards({})
    expect(document.body.querySelector('[data-card="released"]')).toBeNull()
  })
})

/**
 * **预期差那一格的判据**（用户 2026-11 拍板：PCE 预期有值就必须出高低标记）。
 *
 * 标记只由事实里的 `consensus` 决定——服务层「借备源预期」对不上实际值时不写共识，
 * 那一格就渲染不出「高于/低于预期」。这条断言的是**标记本身出不出来**，不是「日志调了一次」。
 */
describe('预期差标记', () => {
  const row = { metricKey: 'US.CORE_PCE.SA.YOY' as const, label: text.cardRows.coreYoy, kind: 'yoy' as const }
  const fact: MacroIndicatorCardFact = {
    metricKey: 'US.CORE_PCE.SA.YOY', state: 'provided', period: '2026-10', value: 3.3, unit: 'percent'
  }

  it('does not draw a mark when the fact carries no expectation', () => {
    expect(chipText(fact, row, text)).toBeUndefined()
  })

  it('draws the mark from the fact expectation, which the backup gate only fills when the actual values agree', () => {
    const chip = chipText({
      ...fact,
      consensus: { value: 3.2, provenance: 'source-survey', asOf: '2026-11-26T00:27:45.000Z' }
    }, row, text)
    expect(chip).toEqual({ label: `+0.1pp · ${text.cardFace.chipUp}`, tone: 'up' })
  })
})

/**
 * 预期数字可点（用户 2026-11-27）：点开进这一格的盘口。
 *
 * 地址只从读数来（`next.expected.marketUrl`，源核对通过才有）。三条判据：
 * 有地址 → 数字本身是链接、href 就是那一条；没有地址 → 页面上一个 `a` 都不许有（别留假控件、
 * 更不许按名字拼地址）；链接只包数字，整行/整卡不是链接。
 */
describe('a clickable expectation opens its own market', () => {
  const at = '2026-11-10T13:30:00.000Z'
  const releaseAt = '2026-12-10T13:30:00.000Z'
  const facts = (marketUrl?: string): readonly MacroIndicatorCardFact[] => [
    { metricKey: 'US.CPI.NSA.YOY', state: 'provided', period: '2026-10', releasedAt: at, value: 3.8, unit: 'percent',
      next: { period: '2026-11', releaseAt, timePrecision: 'minute',
        expected: { value: 3.2, asOf: at, provenance: 'market-implied',
          ...(marketUrl === undefined ? {} : { marketUrl }) } } },
    { metricKey: 'US.CPI.SA.MOM', state: 'provided', period: '2026-10', releasedAt: at, value: 0.3, unit: 'percent',
      next: { period: '2026-11', releaseAt, timePrecision: 'minute', expectedState: 'no-market' } }
  ]

  it('links exactly the expected number to the venue page in the reading', async () => {
    const url = 'https://polymarket.com/event/us-cpi-2026-11'
    await renderCards({ facts: facts(url) })
    const cell = document.body.querySelector<HTMLAnchorElement>('[data-card="upcoming"] dd a.mk-vrow__link')
    expect(cell, '有地址就要可点').not.toBeNull()
    expect(cell!.getAttribute('href')).toBe(url)
    // 外链走法：开新窗口请求交给宿主 openExternal。
    expect(cell!.getAttribute('target')).toBe('_blank')
    expect(cell!.getAttribute('rel')).toBe('noreferrer')
    // 链接只包数字：这一格可点，整行不是链接。
    expect(cell!.textContent).toBe('约 3.2%')
    expect(cell!.closest('a')).toBe(cell)
    expect(cell!.parentElement?.tagName).toBe('DD')
    // 读屏要听得出是哪一格、值是多少。
    expect(cell!.getAttribute('aria-label')).toBe('年率 的盘口（约 3.2%），在浏览器中打开')
  })

  it('renders no link at all when the reading carries no venue address', async () => {
    await renderCards({ facts: facts() })
    expect(document.body.querySelectorAll('a')).toHaveLength(0)
    // 数字照常显示，只是不可点。
    expect(document.body.textContent).toContain('约 3.2%')
  })

  it('leaves the row that has no market alone', async () => {
    await renderCards({ facts: facts('https://polymarket.com/event/us-cpi-2026-11') })
    const rows = [...document.body.querySelectorAll('[data-card="upcoming"] .mk-vrow')]
    const withoutMarket = rows.find((row) => (row.textContent ?? '').includes('暂无预期'))!
    expect(withoutMarket.querySelector('a')).toBeNull()
    expect(document.body.querySelectorAll('a')).toHaveLength(1)
  })
})
