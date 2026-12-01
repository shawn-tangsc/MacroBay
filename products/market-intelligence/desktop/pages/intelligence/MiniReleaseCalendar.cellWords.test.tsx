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
  /** 要渲染的月份；缺省 2026-11（别的月用来验邻月格与 4-03 这类跨月名字）。 */
  month?: string
  dayNotes?: readonly MarketCalendarDayNote[]
  dayNotesState?: 'available' | 'unavailable' | 'disabled'
  events?: readonly MarketCalendarEvent[]
  /** 当月各天的到期（四态原样）+ 重要性三态：**只有 `important` 点蓝条**。 */
  optionsExpiry?: readonly Readonly<{
    day: string
    significance?: 'important' | 'not-important' | 'uncomputable'
  }>[]
}> = {}) => {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const events = options.events ?? [event('2026-11-25')]
  const month = options.month ?? '2026-11'
  await act(async () => root.render(<MiniReleaseCalendar text={text} month={month} today="2026-11-16"
    events={events} timeZone="UTC" now="2026-11-16T00:00:00.000Z" state="ready" refreshing={false}
    cellWords={cellWords}
    {...(options.dayNotesState === undefined ? {} : { dayNotesState: options.dayNotesState })}
    {...(options.dayNotes === undefined ? {} : { dayNotes: options.dayNotes })}
    {...(options.optionsExpiry === undefined ? {} : { optionsExpiry: options.optionsExpiry })}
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
   * **月格三类标记**（界面设计 2026-11-26 定稿）：一格一个通道，靠**位置**分开、不靠优先级，
   * 所以同格可以并存。真机同形三条都在这里：
   * - 11-26（今天 + 休市）→ 红框；
   * - 11-27（半日市 + 到期）→ 红框 + 橘条同格；
   * - 11-12（CPI，一级指标）→ 只有橘条、没有红框。
   */
  const cellAt = (host: HTMLElement, day: string): Element =>
    [...host.querySelectorAll('button.mk-minical__day')].find(cell => cell.querySelector('em')?.textContent === day)!

  it('frames holiday cells and bars tier-1 / expiry cells, keeping the two channels apart', async () => {
    const view = await render({
      dayNotesState: 'available',
      dayNotes: [
        note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' } }),
        note('2026-11-27', { earlyClose: { exchange: 'XNYS', closeLocal: '13:00' } })
      ],
      events: [event('2026-11-12'), expiry('2026-11-27')],
      // 蓝条只给过门槛的那一天（用户 2026-11-26）。
      optionsExpiry: [{ day: '2026-11-27', significance: 'important' as const }]
    })
    try {
      // 节假日四种词都算红框：休市与半日市各一格。
      expect(cellAt(view.host, '26').getAttribute('data-holiday-marker')).toBe('true')
      expect(cellAt(view.host, '27').getAttribute('data-holiday-marker')).toBe('true')
      // 11-27 半日市 + 到期：红框与**上缘蓝条**同时成立；橘条只留给一级指标，不因到期置位。
      expect(cellAt(view.host, '27').getAttribute('data-cell-expiry')).toBe('true')
      expect(cellAt(view.host, '27').getAttribute('data-cell-bar')).toBeNull()
      // 11-12 一级指标：只有橘条，没有红框、没有蓝条。
      expect(cellAt(view.host, '12').getAttribute('data-holiday-marker')).toBeNull()
      expect(cellAt(view.host, '12').getAttribute('data-cell-bar')).toBe('true')
      expect(cellAt(view.host, '12').getAttribute('data-cell-expiry')).toBeNull()
      // 普通日两个都没有；「今天 + 休市」那格不会凭空多出一条橘条。
      expect(cellAt(view.host, '13').getAttribute('data-holiday-marker')).toBeNull()
      expect(cellAt(view.host, '13').getAttribute('data-cell-bar')).toBeNull()
      expect(cellAt(view.host, '26').getAttribute('data-cell-bar')).toBeNull()
    } finally { await view.done() }
  })

  /**
   * 描边与橘条读屏听不到：每格补一句视觉隐藏文本，**但不许盖 `aria-label`**——那会把日期号与
   * 事件名从可访问名里抹掉，这一格就只剩一句「期权交割」。
   */
  it('announces the marks in hidden text instead of replacing the cell’s accessible name', async () => {
    const view = await render({
      events: [event('2026-11-12'), expiry('2026-11-27')],
      optionsExpiry: [{ day: '2026-11-27' }]
    })
    try {
      expect(cellAt(view.host, '12').textContent).toContain(text.minicalMarks.tierOne)
      expect(cellAt(view.host, '27').textContent).toContain(text.minicalMarks.expiry)
      // 隐藏文本与可见内容一起在可访问名里：没有 aria-label 覆盖。
      for (const day of ['12', '27']) expect(cellAt(view.host, day).getAttribute('aria-label')).toBeNull()
      expect(cellAt(view.host, '13').querySelector('[data-cell-marks]')).toBeNull()
      expect(cellAt(view.host, '13').getAttribute('data-cell-bar')).toBeNull()
      // 两个条件同一天都成立时两句都读（不合并成一句，也不只读一条）。
      const both = await render({
        dayNotesState: 'available',
        dayNotes: [note('2026-11-27', { earlyClose: { exchange: 'XNYS', closeLocal: '13:00' } })],
        events: [event('2026-11-27', '核心 CPI 年率'), expiry('2026-11-27')],
        optionsExpiry: [{ day: '2026-11-27' }]
      })
      try {
        expect(cellAt(both.host, '27').textContent).toContain(text.minicalMarks.tierOne)
        expect(cellAt(both.host, '27').textContent).toContain(text.minicalMarks.expiry)
      } finally { await both.done() }
    } finally { await view.done() }
  })

  /**
   * CSS 侧的三个通道（与 DOM 判据分开断，免得「DOM 属性在、样式不在」这种半截）：
   * 1. 红框＝`box-shadow: inset 0 0 0 1px var(--danger)`，**不是**底色——旧的灰罩整条删掉：
   *    它和红框是同一件事的两种说法，实测还会把「今天」的 accent 底吃掉；
   * 2. 橘条＝下缘 2px `var(--caution)`，画在红框内侧（left/right/bottom 各让 1px）；
   * 3. 颜色只走 token，不写字面量。
   */
  it('draws the frame and the bar with tokens, and no longer sinks the cell with a grey veil', () => {
    const styles = readFileSync('products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css', 'utf8')
    // 灰罩那条已经不存在（它会把今天的底色盖掉）。
    expect([...styles.matchAll(/\[data-cell-word='[a-zA-Z]+'\]\s*\{[^}]*background/g)]).toHaveLength(0)
    const frame = styles.slice(styles.indexOf("[data-holiday-marker='true']"))
    const frameBody = frame.slice(frame.indexOf('{') + 1, frame.indexOf('}'))
    expect(frameBody).toContain('box-shadow: inset 0 0 0 1px var(--danger)')
    const bar = styles.slice(styles.indexOf("[data-cell-bar='true']::after"))
    const barBody = bar.slice(bar.indexOf('{') + 1, bar.indexOf('}'))
    for (const declaration of ['left: 1px', 'right: 1px', 'bottom: 1px', 'height: 2px', 'background: var(--caution)']) {
      expect(barBody, `橘条：${declaration}`).toContain(declaration)
    }
    for (const body of [frameBody, barBody]) {
      expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}/)
      expect(body).not.toMatch(/\b(rgb|rgba|hsl)\(/)
    }
    // 图例三个样块：红框、底橘条、顶蓝条，画的正是格子上那三条线，不是另造一套记号。
    expect(styles).toContain('.mk-lgsq--holiday { box-shadow: inset 0 0 0 1px var(--danger); }')
    expect(styles).toContain('.mk-lgsq--bar::after')
    expect(styles).toContain('.mk-lgsq--expiry::after')
  })

  it('keeps 重要到期 for the blue bar in both languages, and 期权到期 for the day group', () => {
    // 两种方言表各判一次：图例那颗蓝条 = 「重要到期」，当日那一组 = 「期权到期」。
    expect(macroIndicatorDrawerText['zh-CN'].minicalMarks.expiry).toBe('重要到期')
    expect(macroIndicatorDrawerText['en-US'].minicalMarks.expiry).toBe('Major expiry')
    // 组标题不许跟着改成「重要」：它是「那天有没有到期」，不是「到期重不重要」。
    expect(macroIndicatorDrawerText['zh-CN'].mkDay.expiryGroup).toContain('期权到期')
    expect(macroIndicatorDrawerText['zh-CN'].mkDay.expiryGroup).not.toContain('重要')
    expect(macroIndicatorDrawerText['en-US'].mkDay.expiryGroup).toContain('Options expiry')
    expect(macroIndicatorDrawerText['en-US'].mkDay.expiryGroup).not.toContain('Major')
  })

  it('shows a legend for the frame and the two bars next to the existing dots', async () => {
    const view = await render()
    try {
      const swatches = [...view.host.querySelectorAll('[data-legend-swatch]')]
      expect(swatches.map(swatch => swatch.getAttribute('data-legend-swatch'))).toEqual(['holiday', 'bar', 'expiry'])
      expect(view.host.querySelector('.mk-minical__lg')?.textContent).toContain(text.minicalLegend.holiday)
      expect(view.host.querySelector('.mk-minical__lg')?.textContent).toContain(text.minicalLegend.bar)
      // 到期在格子里是上缘蓝条，图例也必须有一项；橘条文案里不许再出现它（同一件事说两次）。
      expect(view.host.querySelector('.mk-minical__lg')?.textContent).toContain(text.minicalMarks.expiry)
      expect(text.minicalLegend.bar).not.toContain(text.minicalMarks.expiry)
      /**
       * 「重要到期」这个词不许退回「期权到期」（用户 2026-11-26）：月格以后只有过门槛的到期才点
       * 蓝条，词里不带「重要」的话，某个月没过门槛的日子会被读成「这个月没有到期」。
       */
      expect(text.minicalMarks.expiry).toContain('重要')
      // 而当日列表那一组的标题说的是「期权到期」（那天有没有到期），两个词必须不是同一句——
      // 合成一句就分不出「有到期」和「到期很重要」。
      expect(text.mkDay.expiryGroup).not.toBe(text.minicalMarks.expiry)
      expect(text.mkDay.expiryGroup).not.toContain('重要')
    } finally { await view.done() }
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
      // 26 号有休市词与名字（名字块占两行，只放 1 条、未显示 12 条）；27 号没有词，
      // 照放 3 条、未显示 10 条——正好一比一，证明预算只从有名字的那一格扣。
      dayNotes: [note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' },
        holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' } })],
      events: [...many('2026-11-26', 13), ...many('2026-11-27', 13)]
    })
    try {
      const cellOf = (dayNumber: string): HTMLElement => [...view.host.querySelectorAll('button.mk-minical__day')]
        .find(cell => cell.querySelector('.mk-minical__day-head > em')?.textContent === dayNumber) as HTMLElement
      const withWord = cellOf('26')
      const withoutWord = cellOf('27')
      // ① 有词 + 两位数 → `9+`
      expect(withWord.querySelector('.mk-mcell__more')?.textContent).toBe(calendar.minicalMoreCapped)
      // ② 读屏报真实条数（12 条未显示），`9+` 不进 aria
      const aria = withWord.querySelector('.mk-mcell__more')?.getAttribute('aria-label') ?? ''
      expect(aria).toBe(text.minicalMoreAria.replace('{count}', '12'))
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
    // 这一天**只有短词、没有名字**（源没给名字）：名块不存在就不扣行，仍是 3 条可见、9 条未显示。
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

/**
 * 月格顶部那一行**名字**（用户 2026-11-27 定，界面设计定稿）：休市日的节日名独立一行，
 * 紧挨日期行下面，**不进日期行**（日期行仍是 星 → 日期号 → 短词 → `+N` 四样）。
 *
 * 六条判据：
 * 1. 名字是源值原样（只 trim），可见文本就是完整那一串；
 * 2. 4-03 / 12-24 这类只有交易所口径有名字的日子也出（联邦表里没有 4-03）；
 * 3. 名字缺席 → 整行不渲染（不空行、不占位、不写「未知」）；
 * 4. 邻月格（`data-state="outside"`）照旧不出名字；
 * 5. 名字块固定两行、占掉**这一格**两行：有名字的格子比没名字的少显示两条，`+N` 与读屏条数把少掉的两条算进去；
 * 6. 可访问名里名字只出现一次，且是完整全串（截断只影响视觉）。
 */
describe('月格顶部那一行：休市日的节日名', () => {
  const cellOf = (host: HTMLElement, day: string): HTMLElement =>
    [...host.querySelectorAll<HTMLElement>('button.mk-minical__day')]
      .find(cell => cell.querySelector('.mk-minical__day-head > em')?.textContent === day)!
  const halfDay = (day: string, name: string): MarketCalendarDayNote =>
    note(day, { earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' },
      exchangeHoliday: { exchange: 'XNYS', name, key: name.toLowerCase().replaceAll(' ', '_') } })

  it('puts the source name on its own line right under the date row', async () => {
    const view = await render({ dayNotesState: 'available', dayNotes: [halfDay('2026-11-27', 'Day after Thanksgiving')] })
    try {
      const cell = cellOf(view.host, '27')
      const name = cell.querySelector('[data-mcell-holiday]')
      expect(name, '11-27 那格要有名字行').not.toBeNull()
      expect(name!.textContent).toBe('Day after Thanksgiving')
      // 独立一行：不在日期行里，也不在事件行里；DOM 上紧挨在日期行**下面**。
      expect(name!.closest('.mk-minical__day-head')).toBeNull()
      expect(name!.closest('.mk-mcell__row')).toBeNull()
      expect(name!.previousElementSibling?.classList.contains('mk-minical__day-head')).toBe(true)
      // 日期行一个字没动：短词还在，且仍是那一个。
      expect(cell.querySelector('.mk-minical__day-head [data-cell-word]')?.textContent).toBe(cellWords.earlyClose)
    } finally { await view.done() }
  })

  it('names Good Friday in April and Christmas Eve in December, each from the exchange side', async () => {
    const april = await render({ month: '2026-04', events: [], dayNotesState: 'available',
      dayNotes: [note('2026-04-03', { closed: { exchange: 'XNYS', dayType: 'full' },
        exchangeHoliday: { exchange: 'XNYS', name: 'Good Friday', key: 'good_friday' } })] })
    try {
      expect(cellOf(april.host, '3').querySelector('[data-mcell-holiday]')?.textContent).toBe('Good Friday')
    } finally { await april.done() }
    const december = await render({ month: '2026-12', events: [], dayNotesState: 'available',
      dayNotes: [halfDay('2026-12-24', 'Christmas Eve')] })
    try {
      expect(cellOf(december.host, '24').querySelector('[data-mcell-holiday]')?.textContent).toBe('Christmas Eve')
    } finally { await december.done() }
  })

  it('draws no such line at all when the source gave no name', async () => {
    const view = await render({ dayNotesState: 'available', dayNotes: [
      // 26 有名字、27 只有休市标记没有名字：同一次渲染里一比一。
      note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' },
        holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' } }),
      note('2026-11-27', { closed: { exchange: 'XNYS', dayType: 'full' } })
    ] })
    try {
      expect(cellOf(view.host, '26').querySelector('[data-mcell-holiday]')?.textContent).toBe('Thanksgiving Day')
      const unnamed = cellOf(view.host, '27')
      expect(unnamed.querySelector('[data-mcell-holiday]'), '没名字就不许有这一行').toBeNull()
      // 也不许留占位：格子里没有这一串半成品。
      expect(unnamed.textContent ?? '').not.toContain('未知')
      expect(unnamed.textContent ?? '').not.toContain('（）')
      expect(unnamed.querySelectorAll('.mk-mcell__holiday')).toHaveLength(0)
    } finally { await view.done() }
  })

  it('never names a day that belongs to the neighbouring month', async () => {
    const view = await render({ dayNotesState: 'available', events: [], dayNotes: [
      note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' },
        holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' } }),
      // 12-01 落在 11 月网格的最后一周里，是 outside 格。
      halfDay('2026-12-01', 'Christmas Eve')
    ] })
    try {
      expect(cellOf(view.host, '26').querySelector('[data-mcell-holiday]')?.textContent).toBe('Thanksgiving Day')
      const outside = [...view.host.querySelectorAll<HTMLElement>('.mk-minical__day[data-state="outside"]')]
      expect(outside.length, '这个月网格里要有邻月格').toBeGreaterThan(0)
      for (const cell of outside) {
        expect(cell.querySelector('[data-mcell-holiday]')).toBeNull()
        expect(cell.textContent ?? '').not.toContain('Christmas Eve')
      }
    } finally { await view.done() }
  })

  it('spends two event rows out of that cell for the name block, and the +N count follows', async () => {
    const many = (day: string): readonly MarketCalendarEvent[] =>
      Array.from({ length: 4 }, (_, index) => event(day, `事件${index}`))
    const view = await render({ dayNotesState: 'available',
      events: [...many('2026-11-26'), ...many('2026-11-27')],
      dayNotes: [note('2026-11-26', { closed: { exchange: 'XNYS', dayType: 'full' },
        holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' } })] })
    try {
      const named = cellOf(view.host, '26')
      const unnamed = cellOf(view.host, '27')
      // 名字块固定两行：有名字的格子只放 1 行，没名字的照放 3 行（整月不许统一减二）。
      expect(named.querySelectorAll('.mk-mcell__row')).toHaveLength(1)
      expect(unnamed.querySelectorAll('.mk-mcell__row')).toHaveLength(3)
      // 角标把被扣掉的两条算进去：3 / 1。
      expect(named.querySelector('.mk-mcell__more')?.textContent).toBe('+3')
      expect(unnamed.querySelector('.mk-mcell__more')?.textContent).toBe('+1')
      // 读屏报的条数同一份，不许另写一套。
      expect(named.querySelector('[role="img"]')?.getAttribute('aria-label'))
        .toBe(text.minicalMoreAria.replace('{count}', '3'))
      expect(unnamed.querySelector('[role="img"]')?.getAttribute('aria-label'))
        .toBe(text.minicalMoreAria.replace('{count}', '1'))
    } finally { await view.done() }
  })

  it('reads the full name exactly once in the cell’s accessible name', async () => {
    const view = await render({ dayNotesState: 'available', dayNotes: [halfDay('2026-11-27', 'Day after Thanksgiving')] })
    try {
      const cell = cellOf(view.host, '27')
      // 名字是可见文本（不是 sr-only 那一套），自然进可访问名。
      expect(cell.querySelector('[data-mcell-holiday]')?.closest('.mk-mcell__sr-only')).toBeNull()
      // 不盖 aria-label：日期号与事件名都还在可访问名里。
      expect(cell.getAttribute('aria-label')).toBeNull()
      expect(occurrences(cell, 'Day after Thanksgiving'), '名字只念一次').toBe(1)
    } finally { await view.done() }
  })
})
