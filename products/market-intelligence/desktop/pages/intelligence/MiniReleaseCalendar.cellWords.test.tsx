// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote, MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../shared/i18n/productText'
import { MiniReleaseCalendar } from './MiniReleaseCalendar'
import { macroIndicatorDrawerText } from './macroIndicatorDrawerText'

/**
 * 月格日期行上的**日词**（界面结论 §2.1 / 界面设计 v2 形态①）：一天最多一个词，
 * 优先级 休市 > 半日市 / 延后开市 > 联邦假日，词取 `calendar.cell` 那四格。
 *
 * 四条判据 + 一条结构判据：
 * 1. `available` 且有这一天的标记 → 出词，且只在**那一个**格子里；
 * 2. `disabled`（读者自己关掉）→ 一个词都不铺，仍走视图级那句；
 * 3. `unavailable`（这一年没拉到）→ 一个词都不铺，**但视图级要有一句「休市信息暂时读不到」**，
 *    只出现一次，不与「被关掉」那句并排（判据 3 不许静默）；
 * 4. 同一天多个事实 → 按优先级只出一个词；
 * 5. 角标是日期行里的**末尾 flex 项**，不是绝对定位（两位数 `+12` 才不会压进词里）。
 */
const text = macroIndicatorDrawerText['zh-CN']
const calendar = productText['zh-CN'].pages.intelligence.portal.calendar
// 四格在 `calendar.holiday.cell` 下（不是 `calendar.cell`）。
const cellWords = calendar.holiday.cell

let daySeq = 0
const event = (day: string, name = '核心 CPI 年率'): MarketCalendarEvent => ({
  eventKey: `${name}-${day}-${daySeq++}`, title: name, eventNameKey: 'US.CORE_CPI.NSA.YOY',
  countryCode: 'US', countryName: '美国',
  eventType: 'economic-indicator', importance: 'high', scheduledAt: `${day}T13:30:00.000Z`,
  consensus: null, providerPrevious: null, providerActual: null,
  source: '0xRouter', sourceObservedAt: '2026-11-24T00:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

const note = (day: string, overrides: Partial<MarketCalendarDayNote> = {}): MarketCalendarDayNote =>
  ({ day, ...overrides }) as MarketCalendarDayNote
/**
 * 期权主到期那一行（R46）：`eventNameKey` 是 `evt.options-expiry`、类别 `financial-event`、
 * 档位高，**没有指标码**——月格只会计数，不给它名字位（PRD §2①，用户 2026-11-25 拍板）。
 */
const expiry = (day: string): MarketCalendarEvent => ({
  eventKey: `evt.options-expiry:${day}`, title: 'BTC/ETH 期权月度到期', eventNameKey: 'evt.options-expiry',
  countryCode: 'GLB', eventType: 'financial-event', importance: 'high',
  scheduledAt: `${day}T08:00:00.000Z`, consensus: null, providerPrevious: null, providerActual: null,
  source: '0xRouter', sourceObservedAt: '2026-11-24T00:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

const render = async (options: Readonly<{
  dayNotes?: readonly MarketCalendarDayNote[]
  dayNotesState?: 'available' | 'unavailable' | 'disabled'
  events?: readonly MarketCalendarEvent[]
}> = {}) => {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const events = options.events ?? [event('2026-11-25')]
  await act(async () => root.render(<MiniReleaseCalendar text={text} month="2026-11" today="2026-11-16"
    events={events} timeZone="UTC" now="2026-11-16T00:00:00.000Z" state="ready" refreshing={false}
    cellWords={cellWords}
    {...(options.dayNotesState === undefined ? {} : { dayNotesState: options.dayNotesState })}
    {...(options.dayNotes === undefined ? {} : { dayNotes: options.dayNotes })}
    holidayMarkersOff={calendar.holiday.markersOff} holidayMarkersOffHelp={calendar.holiday.markersOffNote}
    holidayMarkersUnreadable={calendar.holiday.unreadable}
    holidayMarkersUnreadableHelp={calendar.holiday.note.unreadable}
    moreCapped={calendar.minicalMoreCapped}
    onSelectDay={() => undefined} onMonthChange={() => undefined} onRefresh={() => undefined} />))
  return {
    host,
    done: async () => { await act(async () => root.unmount()); host.remove() }
  }
}

const words = (host: HTMLElement): readonly Element[] => [...host.querySelectorAll('[data-cell-word]')]
/** 一句话在整棵树里出现几次（文本节点计数，不看属性）。 */
const occurrences = (host: HTMLElement, sentence: string): number =>
  (host.textContent ?? '').split(sentence).length - 1

describe('the mini calendar puts one holiday word on the date row', () => {
  it('shows the word for the day the read marked, and only that day', async () => {
    const view = await render({
      dayNotesState: 'available',
      dayNotes: [note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' } })]
    })
    try {
      const btn26 = [...view.host.querySelectorAll('button.mk-minical__day')].find(b => b.querySelector('em')?.textContent === '26')
      const found = words(view.host)
      expect(found).toHaveLength(1)
      expect(found[0]!.getAttribute('data-cell-word')).toBe('closed')
      expect(found[0]!.textContent).toBe(cellWords.closed)
      // 词在日期号那一行里，不进事件区、也不占事件行。
      expect(found[0]!.closest('.mk-minical__day-head')).not.toBeNull()
      expect(found[0]!.closest('.mk-mcell__row')).toBeNull()
      // 那天是 26 号：日期号与词在同一个格子里。
      expect(found[0]!.closest('.mk-minical__day')?.textContent).toContain('26')
    } finally { await view.done() }
  })

  it('lays no word when the reader turned the source off — the view sentence is the only line', async () => {
    const view = await render({
      dayNotesState: 'disabled',
      dayNotes: [note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' } })]
    })
    try {
      expect(words(view.host)).toHaveLength(0)
      expect(view.host.querySelectorAll('[data-minical-markers-off]')).toHaveLength(1)
    } finally { await view.done() }
  })

  /**
   * 整年表没拉到：月格一个词都不铺（铺词就是把「读不到」画成「休市」），但**不许静默**——
   * 视图一级要有一句「休市信息暂时读不到」，而且**只出现一次**（它不是按天的标记）。
   * 读者自己关掉源是另一件事、另一句话，这两句不许互相顶替（判据 3 / 13）。
   */
  it('lays no word and says once, at view level, that the holiday table could not be read', async () => {
    const view = await render({
      dayNotesState: 'unavailable',
      dayNotes: [note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' } })]
    })
    try {
      expect(words(view.host)).toHaveLength(0)
      // 读不到不是「读者关的」：被关掉那一句不许出现。
      expect(view.host.querySelectorAll('[data-minical-markers-off]')).toHaveLength(0)
      // 必须有一句，而且整棵树里只有一处——不是每个格子各说一遍。
      const slot = view.host.querySelectorAll('[data-minical-unreadable]')
      expect(slot).toHaveLength(1)
      expect(slot[0]!.textContent).toContain(calendar.holiday.unreadable)
      expect(occurrences(view.host, calendar.holiday.unreadable)).toBe(1)
      // 也不许落进任何一天：格子（原生 button）里一个字都不带。
      for (const cell of view.host.querySelectorAll('button.mk-minical__day')) {
        expect(cell.textContent ?? '').not.toContain(calendar.holiday.unreadable)
      }
    } finally { await view.done() }
  })

  it('keeps one word per day, picked by 休市 > 半日市 / 延后开市 > 联邦假日', async () => {
    const view = await render({
      dayNotesState: 'available',
      dayNotes: [
        // 同一天既是休市又是联邦假日：主句取休市（假日名进当日列表的 ⓘ）。
        note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' }, holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving' } }),
        note('2026-11-27', { earlyClose: { exchange: 'XNYS', closeLocal: '13:00' }, holiday: { scope: 'USA', name: 'Day after Thanksgiving', key: 'day-after' } }),
        note('2026-11-30', { lateOpen: { exchange: 'XNYS', openLocal: '10:30' } }),
        note('2026-11-11', { holiday: { scope: 'USA', name: 'Veterans Day', key: 'veterans' } })
      ]
    })
    try {
      const kinds = words(view.host).map(word => [word.closest('.mk-minical__day')?.textContent, word.getAttribute('data-cell-word')])
      expect(words(view.host)).toHaveLength(4)
      expect(kinds).toEqual([
        [expect.stringContaining('11'), 'holidayOpen'],
        [expect.stringContaining('26'), 'closed'],
        [expect.stringContaining('27'), 'earlyClose'],
        [expect.stringContaining('30'), 'lateOpen']
      ])
      // 一天只一个词。
      for (const word of words(view.host)) {
        expect(word.closest('.mk-minical__day')?.querySelectorAll('[data-cell-word]')).toHaveLength(1)
      }
    } finally { await view.done() }
  })

  /**
   * 「读不到」与「被你关掉」是两件事：前者用告警色 `--caution`，后者仍是灰的（`--muted`）。
   * 颜色只挂在 `data-minical-unreadable` 那一种上——两句同色就等于告诉读者它们是同一类事。
   */
  it('colours the unreadable view sentence with the caution token, not the muted grey', () => {
    const styles = readFileSync('products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css', 'utf8')
    const rule = styles.slice(styles.indexOf(".mk-minical__markers-off[data-minical-unreadable='true']"))
    expect(rule.length, 'readable-sentence colour rule').toBeGreaterThan(0)
    const body = rule.slice(0, rule.indexOf('}'))
    expect(body).toContain('color: var(--caution)')
    // 也不许顺手把「已关闭」那句改成告警色：它是设置状态，不是数据读不到。
    const offRule = styles.slice(styles.indexOf('.mk-minical__markers-off {'), styles.indexOf('}', styles.indexOf('.mk-minical__markers-off {')))
    expect(offRule).toContain('color: var(--muted)')
  })

  /**
   * 压底只给「交易所全天不开」那一种（界面结论 §2.1 / 判据 13）：压底的意思是「这天不可用」，
   * 而半日市、延后开市、假日都照常开市——压底会把它们读成休市；灰度下靠「有字 + 灰底」
   * 两条线索同时表达，不只靠颜色。
   *
   * 两件事一起钉：
   * 1. 规则集合：整个样式表里只有 `[data-cell-word='closed']` 这一条底色规则，颜色走 token；
   * 2. **叠加、不是覆盖**：用 `background-image` + `linear-gradient`，不动 `background-color`——
   *    否则「今天」的浅色底与「选中」的强调底会被灰底整块盖掉（Chief 2026-11-26 定的口径）。
   *    写成 `background:` 简写（会重置 background-color）即红。
   */
  it('sinks only the exchange-closed cell, layered over today and selection with a token colour', () => {
    const styles = readFileSync('products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css', 'utf8')
    const sunk = [...styles.matchAll(/\.mk-minical__day\[data-cell-word='([a-zA-Z]+)'\]\s*\{([^}]*)\}/g)]
      .map(match => ({ word: match[1]!, body: match[2]! }))
    expect(sunk.map(rule => rule.word)).toEqual(['closed'])
    const body = sunk[0]!.body
    // 叠加层：只写背景图，不写简写（简写会把「今天 / 选中」的底色一起重置掉）。
    expect(body).toContain('background-image:')
    expect(body).toContain('linear-gradient(')
    expect(body).not.toMatch(/background:/)
    expect(body).not.toContain('background-color')
    expect(body).toMatch(/var\(--/)
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(body).not.toMatch(/\b(rgb|rgba|hsl)\(/)
    /**
     * **两个停靠点必须是同一个颜色**：压底要的是「一层均匀的灰」，`linear-gradient(x, x)` 画的
     * 才是这一层；两停靠点不同就成了从上到下的渐变（压底变阴影），读者会读成两种意思。
     * 只断言「有 linear-gradient」拦不住这件事——这里把两个停靠点切出来逐字比。
     */
    const gradient = body.replace(/\s+/g, ' ').match(/background-image: linear-gradient\((.*)\);/)
    expect(gradient, '背景图必须是一条 linear-gradient').not.toBeNull()
    const stops = gradient![1]!.split(/,\s*(?=color-mix\()/)
    expect(stops).toHaveLength(2)
    expect(stops[1]).toBe(stops[0])
    expect(stops[0]).toMatch(/^color-mix\(in srgb, var\(--[a-z-]+\) [\d.]+%, transparent\)$/)
  })

  /**
   * 角标降级（产品 2026-11-26 定）：那天**有短词** 且 未显示条数 ≥10 时，可见改成 `9+`（固定值，
   * `+15` 也写 `9+`）；其余情况照印真实数。三条不许越过：
   * 1. 只在「有短词 + 两位数」时降级——没短词的日子整格 103px，照印 `+12`；
   * 2. **短词不许为角标让位**：冲突时永远角标降级，不缩写、不截断、不换行（词仍是完整那个词）；
   * 3. 可见与读屏分开：`aria-label` 仍报真实条数（`minicalMoreAria`），`9+` 不许进 aria。
   */
  it('caps the badge at 9+ only when that day has a word and 10+ rows are hidden', async () => {
    const many = (day: string, count: number): readonly MarketCalendarEvent[] =>
      Array.from({ length: count }, (_, index) => event(day, `事件${index}`))
    const view = await render({
      dayNotesState: 'available',
      // 26 号有休市词；27 号没有词。两天都是 13 条事件 → 各显示 3 条、各未显示 10 条。
      dayNotes: [note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' } })],
      events: [...many('2026-11-26', 13), ...many('2026-11-27', 13)]
    })
    try {
      const cellOf = (dayNumber: string): HTMLElement => [...view.host.querySelectorAll('button.mk-minical__day')]
        .find(cell => cell.querySelector('.mk-minical__day-head > em')?.textContent === dayNumber) as HTMLElement
      const withWord = cellOf('26')
      const withoutWord = cellOf('27')
      // ① 有词 + 两位数 → `9+`
      expect(withWord.querySelector('.mk-mcell__more')?.textContent).toBe(calendar.minicalMoreCapped)
      // ② 读屏报真实条数（10 条未显示），`9+` 不进 aria
      const aria = withWord.querySelector('.mk-mcell__more')?.getAttribute('aria-label') ?? ''
      expect(aria).toBe(text.minicalMoreAria.replace('{count}', '10'))
      expect(aria).not.toContain(calendar.minicalMoreCapped)
      // ③ 短词没为角标让位：还是完整那个词（没缩写、没截断成半句）
      expect(withWord.querySelector('[data-cell-word]')?.textContent).toBe(cellWords.closed)
      // ④ 没短词的日子不降级：照印真实数
      expect(withoutWord.querySelector('[data-cell-word]')).toBeNull()
      expect(withoutWord.querySelector('.mk-mcell__more')?.textContent).toBe(text.minicalMore.replace('{count}', '10'))
    } finally { await view.done() }
  })

  /** 阈值边界：未显示 9 条时仍是真实数 `+9`——降级只在两位数才发生。 */
  it('keeps the real count below the threshold, even on a day with a word', async () => {
    const view = await render({
      dayNotesState: 'available',
      dayNotes: [note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' } })],
      events: Array.from({ length: 12 }, (_, index) => event('2026-11-26', `事件${index}`))
    })
    try {
      const badge = view.host.querySelector('.mk-mcell__more')
      expect(badge?.textContent).toBe(text.minicalMore.replace('{count}', '9'))
    } finally { await view.done() }
  })

  it('keeps the +N badge as the date row’s last flex item, never absolutely positioned', async () => {    const view = await render({
      // 4 条事件、默认最多放 3 条 → 角标出 `+1`。
      events: ['a', 'b', 'c', 'd'].map((suffix) => event('2026-11-25', `事件${suffix}`))
    })
    try {
      const badge = view.host.querySelector('.mk-mcell__more')
      expect(badge).not.toBeNull()
      expect(badge!.closest('.mk-minical__day-head')).not.toBeNull()
      // 是这一行的最后一个孩子：日期号 → 词 → 角标。
      expect(badge!.parentElement?.lastElementChild).toBe(badge)
      // 三条 CSS 规则（角标 / 日期行 / 那天的词）由抽屉那条结构用例钉（`MacroIndicatorDrawer.test.tsx`
      // 「puts the corner badge at the end of the date row…」），这里只钉 DOM 的位置关系，不重复一份。
    } finally { await view.done() }
  })

  /**
   * 期权到期那一行**拿到期事件自己**验一遍（此前只靠通用规则「没有指标码 → 未标级 → 只计数」，
   * 没有一条用例是拿到期行去断的）。两件事一起断：名字**不许**进格，**条数要算**进角标。
   *
   * 判据落在 `filterVisibleByTier` 一处；把到期行放进 `visible`（格子里出名字）这条必须红。
   */
  it('counts the options expiry in the +N badge and never lets its name into the month cell', async () => {
    const view = await render({ events: [expiry('2026-11-25')] })
    try {
      const cell = [...view.host.querySelectorAll('button.mk-minical__day')]
        .find(button => button.querySelector('em')?.textContent === '25')!
      expect(cell, '25 号那一格').not.toBeUndefined()
      // 名字不进格：到期行没有指标码，归「未标级」。
      expect(cell.querySelectorAll('.mk-mcell__row')).toHaveLength(0)
      expect(cell.textContent).not.toContain('BTC/ETH 期权月度到期')
      // 但**要计数**：角标 +1，这条到期没有丢，读者知道那天有事。
      expect(cell.querySelector('.mk-mcell__more')?.textContent).toBe('+1')
    } finally { await view.done() }
  })
})
