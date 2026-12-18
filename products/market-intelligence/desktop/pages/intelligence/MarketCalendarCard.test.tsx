// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ShellLanguageProvider, useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../shared/i18n/productText'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'
import { formatDashboardNotional } from '@capabilities/derivatives/ui'
import {
  CalendarTextProvider, MarketCalendarCard as CapabilityMarketCalendarCard
} from '@capabilities/event-watch/ui'
import { formatReadableAnalysisValue, readableAnalysisName } from '../../../contracts/marketAnalysisReadableText'
import { crossAssetSignedValue } from '../../features/industry/cross-asset/crossAssetFormat'
import { holidayDayStatusCopy } from '@capabilities/event-watch/ui'
import { calendarDayStatusSlot } from '@capabilities/event-watch/ui'
import type { CalendarCardRow } from '@capabilities/event-watch/ui'
import type { MarketCalendarDayNote } from '@capabilities/event-watch/browser'

/** 产品挂载处注入：文案解析器、共用格式化函数、导航动作与示例时钟。 */
type CardProps = Omit<Parameters<typeof CapabilityMarketCalendarCard>[0], 'format' | 'onOpenSourcesSettings'>
function MarketCalendarCard(props: CardProps) {
  const language = useShellLanguage()
  return <CalendarTextProvider resolveText={(key) => resolveProductTextKey(language, key)}>
    <CapabilityMarketCalendarCard {...props}
      format={{
        readableName: (names, kind, id) => readableAnalysisName(names as never, kind, id),
        formatValue: (value, unit, locale) => formatReadableAnalysisValue(value, unit, locale),
        signedValue: crossAssetSignedValue,
        formatNotional: formatDashboardNotional
      }}
      onOpenSourcesSettings={() => undefined}
    />
  </CalendarTextProvider>
}

const styles = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/intelligence.css'), 'utf8')

function calendarText(language: 'zh-CN' | 'en-US') {
  const portal = productText[language].pages.intelligence.portal
  return {
    ...portal.calendarCard,
    // The card's own short labels, not the calendar page's: the rail is 84px wide.
    categories: portal.calendarCard.categories,
    // 三条线的名字归跨资产那份词表（`crossAsset.assets`），卡片不再抄一份。
    assets: portal.dashboard.crossAsset.assets,
    readableNames: portal.analysisWorkspace.readableNames
  }
}
const text = calendarText('zh-CN')
/** 夹具按域类型写：`Record<string, unknown>` 会把 `surprise.direction` 放宽成 `string`，整条行就对不上了。 */
const row = (overrides: Partial<CalendarCardRow> = {}): CalendarCardRow => ({
  eventKey: 'US.CPI.RELEASE.2026-M10', titleKey: 'cpi', month: '2026-10', date: '2026-10-13', at: '2026-10-13T12:30:00.000Z',
  importance: 'high' as const, kind: 'released-changed' as const, category: 'economic-indicator' as const, actual: null, previous: null, consensus: null,
  surprise: { direction: 'consensus-unavailable', value: null, unit: null, reason: 'missing-consensus' },
  awaitingData: false, ...overrides
})

async function render(node: React.ReactElement, language: 'zh-CN' | 'en-US' = 'zh-CN', timeZone = 'UTC') {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(
    <ShellLanguageProvider language={language}><ShellTimeZoneProvider timeZone={timeZone}>{node}</ShellTimeZoneProvider></ShellLanguageProvider>
  ))
  return host
}

it('shows the country through the same three-step fallback as the day list', async () => {
  // 用户 2026-11-16：这张卡以前写的是「有名字才画」，缺了就整格消失；当日列表那条是
  // 名字 → 原码 → 「未知国家」。同一件事两个判断，屏幕上就是「一块有一块没有」。
  const cases = [
    [{ countryName: '美国', countryCode: 'US' }, '美国'],
    [{ countryCode: 'USA' }, 'USA'],
    [{}, '未知国家']
  ] as const
  for (const [country, expected] of cases) {
    const host = await render(<MarketCalendarCard projection={{ today: [row(country)], upcoming: [], state: 'available'}}
      state="ready" sourcesState="available" onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
    expect(host.querySelector('[data-country]')?.textContent, JSON.stringify(country)).toBe(expected)
    host.remove()
  }
})

it('keeps the card’s unknown-country copy word-for-word with the day list’s', () => {
  // 两处文案是同一个事实；一字之差就会在屏幕上出现两种说法。这条是那个漂移的棘轮。
  for (const language of ['zh-CN', 'en-US'] as const) {
    expect(productText[language].pages.intelligence.portal.calendarCard.unknownCountry)
      .toBe(productText[language].pages.intelligence.portal.calendar.market.unknownCountry)
  }
})

it('keeps the frame and the rows, and veils only the data area when no source is enabled', async () => {
  // 2026-11-11 终稿：不是「整块换掉卡」，而是卡框/标题/数据区照常在，上面盖一层遮罩。
  // 断「日期分组容器仍在 DOM 里（被遮罩盖住）」——这正是把整块替换改回去会红的那一条。
  const host = await render(<MarketCalendarCard projection={{ today: [row()], upcoming: [], state: 'available'}}
    sourcesState="disabled" onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  const veil = host.querySelector('.mi-source-veil')
  expect(veil?.getAttribute('data-state')).toBe('disabled')
  expect(veil?.textContent).toContain(productText['zh-CN'].pages.intelligence.portal.data.sourcesNotEnabled)
  // 恰一颗按钮：去启用。
  const actions = veil?.querySelectorAll('button') ?? []
  expect(actions).toHaveLength(1)
  expect(actions[0]?.textContent).toBe(productText['zh-CN'].pages.intelligence.portal.data.enableSources)
  // 数据区还在：事件行仍渲染，只是被 inert 包住（Tab 只停在按钮上）。
  const list = host.querySelector('.mi-calendar-card__list')
  expect(list, 'the rows stay in the DOM under the veil').not.toBeNull()
  const content = list?.closest('[inert]')
  expect(content, 'the content behind the veil is inert').not.toBeNull()
  // 旧实现（整块换掉卡）会把列表删掉，也会留一个 `.mi-source-card` 块。
  expect(host.querySelector('.mi-source-card')).toBeNull()
  // 遮罩钉在可见窗上：滚动容器自己带上标记，遮罩宿主是它的**直接**子元素（那条 `>` 规则靠这个）。
  // 这一窗比内容矮时（事件多的一天），遮罩若随内容长高，那句话与按钮就落在窗外了。
  const body = host.querySelector('.mi-calendar-card__body')
  expect(body?.getAttribute('data-veiled')).toBe('true')
  // 遮罩宿主是**直接**子元素：那条 `>` 规则只对直接子元素生效，包深一层就静默失效。
  const veilHost = body?.firstElementChild
  expect(veilHost?.classList.contains('mi-source-veil-host')).toBe(true)
  expect(veilHost?.querySelector('.mi-source-veil')).not.toBeNull()
})

// 遮罩不是常驻样式：源都可用时这一窗照常滚，别把正常的滚动一起关掉。
it('leaves the body scrolling when every source is usable', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row()], upcoming: [], state: 'available'}}
    sourcesState="available" onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.querySelector('.mi-source-veil')).toBeNull()
  const body = host.querySelector('.mi-calendar-card__body')
  expect(body).not.toBeNull()
  expect(body?.hasAttribute('data-veiled')).toBe(false)
})

it('locks the visible window while veiled, and keeps the veil in it', () => {
  const bodyStart = styles.indexOf(".mi-calendar-card__body[data-veiled='true'] {")
  expect(bodyStart, 'the veiled window stops scrolling').toBeGreaterThan(-1)
  expect(styles.slice(bodyStart, styles.indexOf('}', bodyStart))).toContain('overflow: hidden')
  const hostStart = styles.indexOf(".mi-calendar-card__body[data-veiled='true'] > .mi-source-veil-host {")
  expect(hostStart, 'the veil fills the window instead of growing with the rows').toBeGreaterThan(-1)
  expect(styles.slice(hostStart, styles.indexOf('}', hostStart))).toContain('height: 100%')
  // 正常态那条仍在：只有遮罩态才不滚。
  const baseStart = styles.indexOf('.mi-calendar-card__body {')
  expect(styles.slice(baseStart, styles.indexOf('}', baseStart))).toContain('overflow: auto')
})

it('keeps the body and says "no source configured yet" behind the veil', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [], upcoming: [], state: 'empty'}}
    sourcesState="missing" onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  const veil = host.querySelector('.mi-source-veil')
  expect(veil?.getAttribute('data-state')).toBe('missing')
  expect(veil?.textContent).toContain(productText['zh-CN'].pages.intelligence.portal.data.sourcesNotConfigured)
  const actions = veil?.querySelectorAll('button') ?? []
  expect(actions).toHaveLength(1)
  expect(actions[0]?.textContent).toBe(productText['zh-CN'].pages.intelligence.portal.data.configureSources)
  // 卡框与内容区都还在（不是整块换掉）。
  expect(host.querySelector('.mi-calendar-card__body')).not.toBeNull()
  expect(host.querySelector('.mi-source-card')).toBeNull()
})

it('puts the provider country next to the kind chip, so two same-named events stay apart', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({ titleKey: '9月未季调消费者物价指数(年率)', countryName: '美国' }), row({ eventKey: 'other', titleKey: '9月未季调消费者物价指数(年率)', countryName: '日本' })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect([...host.querySelectorAll('[data-country]')].map(node => node.textContent)).toEqual(['美国', '日本'])
})

it('never shows the raw event key, and shows a date when there is no clock time', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({ titleKey: 'core-cpi', at: null, date: '2026-10-14' })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.textContent).not.toContain('core-cpi')
  expect(host.textContent).toContain('核心 CPI')
  expect(host.textContent).toContain('10-14')
  expect(host.textContent).toContain('时间待定')
})

it('shows both sections with the event name, time and importance', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({ kind: 'released-changed', at: '2026-10-11T06:00:00.000Z', actual: '0.3%', previous: '0.1%' }), row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.textContent).toContain(text.title)
  expect(host.textContent).toContain(text.todaySection)
  // 「待发布」整段已撤（用户 2026-12-02）：标题与行都不出现。
  expect(host.textContent).not.toContain('待发布')
  expect(host.textContent).toContain('消费者物价指数（CPI）')
  // The row shows the day and the clock in the reader's zone, not the ISO instant.
  expect(host.textContent).toContain('10-13 12:30')
  expect(host.querySelectorAll('[data-calendar-card-row]')).toHaveLength(2)
  // Without a statable surprise the readings stay: the card has no verdict to replace them with.
  // The clock and the kind share the left metadata rail; the right side is the event stack.
  const firstRow = host.querySelector('.mi-calendar-card__row')!
  expect(firstRow.querySelector('.mi-calendar-card__row-when time')?.textContent).toContain('10-11 06:00')
  expect(firstRow.querySelector('.mi-calendar-card__row-when .mi-calendar-card__row-kind')?.textContent).toBe('经济指标')
  expect(firstRow.querySelector('.mi-calendar-card__row-main .mi-calendar-card__row-title')?.textContent).not.toContain('经济指标')
  expect(firstRow.querySelector('.mi-calendar-card__row-main .mi-calendar-card__row-value')?.textContent).toContain('实际值 0.3%')
  expect(host.textContent).toContain('实际值 0.3%')
  expect(host.textContent).toContain('前值 0.1%')
  // No verdict to state: the readings speak for themselves instead of an extra "no consensus" badge.
  expect(firstRow.querySelector('[data-calendar-surprise]')).toBeNull()
})

/**
 * 卡级日状态槽（界面结论 §3.4）：`</header>` 之后、`__body` **之前**的一个节点，`veil === undefined &&
 * state === 'ready'` 就在。为什么必须在 body 外面：body 是 `overflow: auto` 的滚动区，常驻状态跟着
 * 内容滚走，读者滚到一半就看不见「为什么今天什么都没有」。
 *
 * 一条槽**换**内容、绝不并排（一天只一条主句）：
 * - `disabled` → 视图级一句 `markersOff`（读者自己关的源，不按天画）；
 * - `marker` → 那天的主句 + ⓘ；那天 0 条事件时**不再出空态句**（标记已经回答了「为什么这里是空的」）；
 * - 整月读不到（`unavailable`）→ 卡片这一级说一句「休市信息暂时读不到」+ ⓘ（卡片上没有月格标题行，
 *   这句的落点就是这里）；空态句照旧传（那是另一件事：这块也没读到内容）；
 * - `none` / 三态缺席 → 整块不画。
 */
it('fills the day-status slot between the header and the scrolling body', async () => {
  const portal = productText['zh-CN'].pages.intelligence.portal
  const holiday = portal.calendar.holiday
  const renderCard = (calendarExtras: Readonly<{ today: string; dayNotes?: readonly { day: string; closed?: { exchange: 'XNYS' } }[]; dayNotesState?: 'available' | 'unavailable' | 'disabled' }>,
    projection: Parameters<typeof MarketCalendarCard>[0]['projection'] = { today: [], upcoming: [], state: 'empty' }) => render(
    <MarketCalendarCard projection={projection} state="ready" sourcesState="available" calendarExtras={calendarExtras as never}
      onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)

  // ① 读者自己关掉了源：整棵树里只出现一次，而且在 body 外面。
  const off = await renderCard({ today: '2026-10-13', dayNotesState: 'disabled' })
  const offNodes = off.querySelectorAll('[data-calendar-card-day-slot]')
  expect(offNodes).toHaveLength(1)
  expect(offNodes[0]!.textContent).toContain(holiday.markersOff)
  expect(offNodes[0]!.closest('.mi-calendar-card__body')).toBeNull()
  expect(offNodes[0]!.querySelector('button')).not.toBeNull()
  off.remove()

  // ② 休市日：那天一条事件都没有，主句仍然要在——空态句让位（标记就是答案）。
  const closed = await renderCard({ today: '2026-10-13', dayNotesState: 'available', dayNotes: [{ day: '2026-10-13', closed: { exchange: 'XNYS' } }] })
  const closedSlot = closed.querySelector('[data-calendar-card-day-slot]')
  expect(closedSlot?.textContent).toContain(holiday.closed)
  expect(closedSlot?.querySelector('button')).not.toBeNull()
  expect(closed.textContent).not.toContain(text.emptyLatest)
  closed.remove()

  // ③ 整月读不到：卡片这一级一句 + 空态句照旧（这是两件事：休市表没拿到，但内容这块也没读到）。
  const unreadable = await renderCard({ today: '2026-10-13', dayNotesState: 'unavailable' })
  const unreadableSlot = unreadable.querySelector('[data-calendar-card-day-slot]')
  expect(unreadableSlot?.textContent).toContain(holiday.unreadable)
  expect(unreadable.textContent).toContain(text.emptyLatest)
  unreadable.remove()

  // ④ 那天没有状态（源开着、这天不是休市）/ 三态缺席：整块不画，空态句照旧。
  for (const read of [{ today: '2026-10-13', dayNotesState: 'available' as const }, { today: '2026-10-13' }]) {
    const host = await renderCard(read)
    expect(host.querySelectorAll('[data-calendar-card-day-slot]')).toHaveLength(0)
    expect(host.textContent).toContain(text.emptyLatest)
    host.remove()
  }
})

/**
 * 休市 ⓘ 的拼句**只有一份实现**（Chief 2026-11-26）：卡片与抽屉都调 `holidayDayStatusCopy`。
 *
 * 以前卡片自己又拼一遍（取键 + 填 `{dayType}` + 用 `note.join` 连段），改连接符或加一个占位就得改
 * 两处，漏一处两个界面就两套说法。两条断言，各钉一侧：
 * ① 卡片渲染出来的 ⓘ 文本 === 抽屉那条字符串（同一个判定函数、同一个出口、同一份文案表）**逐字相同**；
 * ② 两侧都等于按文案表拼出来的金句——所以把 `holidayDayStatusCopy` 的连接符改错，卡片与抽屉**同时红**：
 * **红成一片，才说明只有一份**。
 */
const holidayCopyCase = (): Readonly<{
  today: string
  dayNotes: readonly MarketCalendarDayNote[]
  drawerHelp: string | undefined
  golden: string
}> => {
  const today = '2026-10-13'
  // 两段：假日名 + 半日市收盘（`closed` 那一支只有一段，用不上连接符，也就钉不住连接符）。
  const dayNotes: readonly MarketCalendarDayNote[] = [{
    day: today,
    holiday: { scope: 'USA', name: '感恩节', key: 'thanksgiving' },
    earlyClose: { exchange: 'XNYS', closeLocal: '13:00' }
  }]
  // `resolveProductTextKey` 要语言与键两个参数：只传键会拿键当语言，整条解成空串（假绿/假红都从这里来）。
  const resolveZh = (key: string): string => resolveProductTextKey('zh-CN', key)
  // 抽屉渲染的就是这个函数的 `help`（同一个 slot、同一份文案表）——这就是「抽屉那条字符串」。
  const drawerHelp = holidayDayStatusCopy(
    calendarDayStatusSlot({ dayNotes, dayNotesState: 'available' }, today), resolveZh)?.help
  const holiday = productText['zh-CN'].pages.intelligence.portal.calendar.holiday
  const golden = [
    holiday.note.holiday.replace('{name}', '感恩节'),
    holiday.note.earlyClose.replace('{time}', '13:00')
  ].join(holiday.note.join)
  return { today, dayNotes, drawerHelp, golden }
}

it('renders the same holiday ⓘ sentence as the drawer, word for word', async () => {
  const { today, dayNotes, drawerHelp, golden } = holidayCopyCase()
  const host = await render(<MarketCalendarCard projection={{ today: [], upcoming: [], state: 'empty' }}
    state="ready" sourcesState="available"
    calendarExtras={{ today, dayNotesState: 'available', dayNotes }}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  const trigger = host.querySelector('[data-calendar-card-day-slot] button[aria-label="查看说明"]') as HTMLButtonElement | null
  expect(trigger).not.toBeNull()
  await act(async () => { trigger!.click() })
  // 卡片上不止一颗 ⓘ：按触发器的 `aria-describedby` 认准这一颗的内容，不拿整页文本凑。
  const cardHelp = document.getElementById(trigger!.getAttribute('aria-describedby')!)?.textContent
  expect(drawerHelp).toBeDefined()
  // ① 逐字相同：卡片 DOM 与抽屉那条字符串完全相等（不是「都包含某个词」）。
  expect(cardHelp).toBe(drawerHelp)
  // ② 卡片这一侧也走同一张连接符表。
  expect(cardHelp, '卡片').toBe(golden)
  host.remove()
})

/**
 * 抽屉那一侧的同一条金句。抽屉渲染的就是 `holidayDayStatusCopy(...).help`，
 * 但它自己的用例只断「有没有那几句」，**没有一条守连接符**——改连接符时它会静默绿着。
 * 这一条补上：两侧同时红，才证明拼句只有一份。
 */
it('keeps the drawer’s holiday ⓘ on the copy table’s own connector', () => {
  const { drawerHelp, golden } = holidayCopyCase()
  expect(drawerHelp, '抽屉').toBe(golden)
})

/**
 * 「休市信息暂时读不到」在卡片与抽屉里**必须是同一个颜色**（Chief 2026-11-26）。
 *
 * 同一个词两个颜色，读者会当成两个不同状态：抽屉里它是失败态（`--caution`），卡片上若还是次级灰
 * （`--muted`），一句话就被读成「可以不看」。而「休市标记已关闭」是**读者的选择**、不是失败，
 * 两者同槽互斥但颜色分开——它留在 `--muted`。
 *
 * 这条断的是**两边引用同一个 token**（不是两个碰巧相同的颜色值）：卡片那条规则与抽屉那条规则
 * 各自解析出来的颜色 token 相等。
 */
it('paints the unreadable holiday sentence in the same caution colour as the drawer', () => {
  const tokenOf = (rule: string): string => /color:\s*var\((--[\w-]+)\)/u.exec(rule)?.[1] ?? ''
  const cardRule = /\.mi-calendar-card__day-slot\[data-calendar-card-day-slot='unreadable'\] \{([^}]*)\}/u.exec(styles)?.[1] ?? ''
  expect(cardRule, '卡片那条读不到的规则').not.toBe('')
  // 抽屉那条：同一句、同一槽、告警色（`macroIndicatorDrawer.css` 里最小日历那一句）。
  const drawerStyles = readFileSync(resolve(process.cwd(),
    'products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css'), 'utf8')
  const drawerRule = /\.mk-minical__markers-off\[data-minical-unreadable='true'\] \{([^}]*)\}/u.exec(drawerStyles)?.[1] ?? ''
  expect(drawerRule, '抽屉那条读不到的规则').not.toBe('')
  expect(tokenOf(cardRule)).toBe('--caution')
  // 两处引用的是**同一个 token**，不是两个恰好看上去一样的值。
  expect(tokenOf(cardRule)).toBe(tokenOf(drawerRule))
  // 「休市标记已关闭」是读者的选择，不是失败：它仍是次级灰，不跟着变告警色。
  const offRule = /\.mi-calendar-card__day-slot \{([^}]*)\}/u.exec(styles)?.[1] ?? ''
  expect(offRule).toContain('color: var(--muted)')
})

/**
 * 期权到期（R46 §2②/§3）：**数值位挂在标准表那一天的事件行上**，卡片上只有一个数——BTC + ETH 合计。
 *
 * 口径：`available` 且契约给了合计才印金额（`formatDashboardNotional`，不手拼）；缺腿 / 读不到 /
 * 没采到各出各自的词，**绝不拿一条腿当合计**，也绝不静默成「没有到期」；「仅 Deribit」是来源位
 * （PRD §2②：标覆盖范围的是卡片与详情）。
 */
const expiryRow = (overrides: Partial<CalendarCardRow> = {}): CalendarCardRow => row({
  // 市场腿的 `titleKey` 是**已本地化的名字**（换语言就变）；认行只认 `eventNameKey`。
  eventKey: `evt.options-expiry:2026-10-15`, titleKey: 'BTC/ETH 期权月度到期', eventNameKey: 'evt.options-expiry',
  date: '2026-10-15', at: '2026-10-15T08:00:00.000Z', category: 'financial-event', ...overrides
})
const expiryText = productText['zh-CN'].pages.intelligence.portal.calendar.optionsExpiry
const renderExpiry = (optionsExpiry: readonly Record<string, unknown>[], projection: Parameters<typeof MarketCalendarCard>[0]['projection']) => render(
  <MarketCalendarCard projection={projection} state="ready" sourcesState="available"
    calendarExtras={{ today: '2026-10-13', optionsExpiry: optionsExpiry as never }}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
const releasedWithExpiryRow = { today: [expiryRow()], upcoming: [], state: 'available' as const }

it('prints the two-leg total on the day’s own row, never a single leg', async () => {
  const total = 1_200_000_000
  const host = await renderExpiry([{
    day: '2026-10-15', state: 'available', snapshotAt: '2026-10-13T00:00:00.000Z',
    btc: { notionalUsd: 800_000_000 }, eth: { notionalUsd: 400_000_000 }, totalNotionalUsd: total
  }], releasedWithExpiryRow)
  const cell = host.querySelector('[data-calendar-options-expiry]')
  expect(cell?.getAttribute('data-calendar-options-expiry')).toBe('available')
  expect(cell?.textContent).toContain(formatDashboardNotional(total))
  // 卡片**不印**规模标签（Chief 2026-11-25）：标签自带 Deribit，与来源位并排就是一行两个 Deribit。
  expect(cell?.textContent).not.toContain(expiryText.sizeLabel)
  // 单条腿的数不许出现在这一行（那会被读成全量）。
  expect(cell?.textContent).not.toContain(formatDashboardNotional(800_000_000))
  host.remove()
})

it('puts the single-venue source on the row, because the card states the scope', async () => {
  const host = await renderExpiry([{ day: '2026-10-15', state: 'available', totalNotionalUsd: 1_200_000_000 }],
    releasedWithExpiryRow)
  const venue = host.querySelector('[data-options-expiry-venue]')
  expect(venue?.textContent).toBe(expiryText.venueOnly)
  // 同一行里就有规模：来源位与数字是一个整体，不是角落里一句话。
  expect(venue?.closest('.mi-calendar-card__row-expiry')?.textContent).toContain(formatDashboardNotional(1_200_000_000))
  // 别的行没有来源位。
  const other = await render(<MarketCalendarCard projection={{ today: [row()], upcoming: [], state: 'available' }}
    state="ready" sourcesState="available" calendarExtras={{ today: '2026-10-13' }}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(other.querySelector('[data-options-expiry-venue]')).toBeNull()
  other.remove()
  host.remove()
})

it('says 未提供 rather than printing a number when the total is missing', async () => {
  const host = await renderExpiry([{
    day: '2026-10-15', state: 'available', snapshotAt: '2026-10-13T00:00:00.000Z',
    btc: { notionalUsd: 800_000_000 }
  }], releasedWithExpiryRow)
  const cell = host.querySelector('[data-calendar-options-expiry]')
  expect(cell?.textContent).toContain(expiryText.notProvided)
  expect(cell?.textContent).not.toContain('$')
  host.remove()
})

it('words the other three states, and never turns them into “no expiry”', async () => {
  const cases = [
    ['unreadable', expiryText.temporarilyUnreadable],
    ['not-collected', expiryText.notConnected],
    ['missing-underlying-price', expiryText.notProvided]
  ] as const
  for (const [state, sentence] of cases) {
    const host = await renderExpiry([{ day: '2026-10-15', state }], releasedWithExpiryRow)
    const cell = host.querySelector('[data-calendar-options-expiry]')
    expect(cell?.getAttribute('data-calendar-options-expiry'), state).toBe(state)
    expect(cell?.textContent, state).toContain(sentence)
    expect(cell?.textContent, state).not.toMatch(/\$\d/)
    // 这一行照常出现：词各说各的，不画成「没有到期」。
    expect(host.textContent, state).not.toContain(text.empty)
    host.remove()
  }
})

/**
 * **同一天只许一行**：到期日的事件行本来就在标准表里（`evt.options-expiry`，08:00）。
 * 另起一条 `<li>` 印 MM-DD，读者就会看到同一天两个名字、两个日期。
 */
it('draws one row for the expiry day, with the name appearing once', async () => {
  const host = await renderExpiry([{ day: '2026-10-15', state: 'available', totalNotionalUsd: 1_200_000_000 }],
    releasedWithExpiryRow)
  expect(host.querySelectorAll('.mi-calendar-card__row')).toHaveLength(1)
  // 名字、来源位、金额各只出现一次（同一天一行、一行一个名字）。
  expect((host.textContent ?? '').split(expiryText.title.monthly).length).toBe(2)
  expect((host.textContent ?? '').split(expiryText.venueOnly).length).toBe(2)
  expect((host.textContent ?? '').split(formatDashboardNotional(1_200_000_000)).length).toBe(2)
  host.remove()
})

/**
 * 期权到期这一行的时刻（Chief 2026-11-25，产品审）：印的是**UTC 结算时刻 08:00Z 经壳的格式化器
 * 换算**，不是读者本地重算的一天，也不是写死的「08:00」。
 *
 * 08:00Z 在 `Asia/Shanghai` 是 16:00、在 `America/New_York`（12 月，EST）是 03:00——两个时区都必须
 * 跟着设置走（同一行、同一个原子时刻）。谁把这一格改成「`entry.day` + 拼一个钟点」、或者直接印
 * UTC 的 08:00，这里先红。08:00→16:00 的换算本身是通用格式化器的活，这条守的是**这一行走了它**。
 */
it('prints the options expiry row in the reader time zone, from the UTC settlement instant', async () => {
  const renderAt = (timeZone: string, day: string, at: string) => render(
    <MarketCalendarCard projection={{ today: [row({ kind: 'released-changed', date: day, at })], upcoming: [], state: 'available' }}
      state="ready" sourcesState="available" calendarExtras={{ today: day }}
      onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />, 'zh-CN', timeZone)
  // 上海（UTC+8）：08:00Z → 16:00，同一天。
  const shanghai = await renderAt('Asia/Shanghai', '2026-10-15', '2026-10-15T08:00:00.000Z')
  expect(shanghai.querySelector('[data-calendar-card-row] time')?.textContent).toBe('10-15 16:00')
  shanghai.remove()
  // 纽约（12 月，EST = UTC−5）：08:00Z → 03:00，同一天。
  const newYork = await renderAt('America/New_York', '2026-12-15', '2026-12-15T08:00:00.000Z')
  expect(newYork.querySelector('[data-calendar-card-row] time')?.textContent).toBe('12-15 03:00')
  newYork.remove()
})

/**
 * 窄列下的完整性（Chief 2026-11-25，真机视角）：到期那一行有三样东西——金额、来源位、一颗 ⓘ。
 *
 * 它**不能挂在 `.mi-calendar-card__row-value` 上**：那条是别的行在用的
 * `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`，到期行末尾多一颗 ⓘ 之后，
 * 窄列下 ⓘ 或金额先被省略掉——读者看到的是半句话，还点不到解释。
 *
 * 所以这里钉两件事：① 这一块是自己的 class，规则允许换行、不管字号写 px（走 `--font-*` 档位）；
 * ② 三样东西都在块里，金额是独立一项（换行时不会被从中间切开）。
 */
it('keeps the expiry amount and its ⓘ whole in a narrow column', async () => {
  const host = await renderExpiry([{ day: '2026-10-15', state: 'available', totalNotionalUsd: 1_200_000_000 }],
    releasedWithExpiryRow)
  const block = host.querySelector('[data-calendar-options-expiry]')
  // ① 不复用那条会截断的读数规则。
  expect(block?.className).not.toContain('mi-calendar-card__row-value')
  const rule = /\.mi-calendar-card__row-expiry \{([^}]*)\}/u.exec(styles)?.[1] ?? ''
  expect(rule, '到期块自己的规则').not.toBe('')
  expect(rule).toContain('flex-wrap: wrap')
  expect(rule).toContain('white-space: normal')
  // 「收起再省略」那一套在这块上一条都不许有：它正是会把 ⓘ 吃掉的东西。
  expect(rule).not.toContain('overflow: hidden')
  expect(rule).not.toContain('ellipsis')
  // 字号走档位；写死数字由这条与全仓棘轮一起挡。
  expect(rule).toMatch(/font-size:\s*var\(--font-/u)
  expect(rule).not.toMatch(/font-size:\s*\d/u)
  // ② 金额、来源位、ⓘ 三样都在，金额自己是一项。
  expect(block?.querySelector('.mi-calendar-card__row-expiry-value')?.textContent)
    .toBe(formatDashboardNotional(1_200_000_000))
  expect(block?.querySelector('[data-options-expiry-venue]')?.textContent).toBe(expiryText.venueOnly)
  expect(block?.querySelector('button[aria-label]')).not.toBeUndefined()
  host.remove()
})

/**
 * 结构保证（界面结论 §2.1，界面设计 2026-11-25 的探针之后）。
 *
 * 探针实测那一版「金额完整」是靠 `overflow-wrap: anywhere` 的**继承**成立的：换行发生在收缩之前，
 * 所以量出来金额宽＝文字宽。但容器一旦比金额自己还窄，继承下来的 `anywhere` 就会把 `$4.00B`
 * 从中间折成两行——那是实测覆盖不到的地方。这里把它变成结构上的保证：
 * - `flex: none`：两项都**不参与收缩**，宁可整项换到下一行，也不被压窄；
 * - `white-space: nowrap`：金额内部不可断（`nowrap` 下 `overflow-wrap` 不生效），
 *   `$` 与数字永远在同一行。
 */
it('keeps the expiry amount and its source as whole, unshrinkable items', () => {
  const value = /\.mi-calendar-card__row-expiry-value \{([^}]*)\}/u.exec(styles)?.[1] ?? ''
  const venue = /\.mi-calendar-card__row-expiry-venue \{([^}]*)\}/u.exec(styles)?.[1] ?? ''
  expect(value, '金额那一项自己的规则').not.toBe('')
  expect(value).toContain('flex: none')
  expect(value).toContain('white-space: nowrap')
  expect(venue, '来源位那一项自己的规则').not.toBe('')
  expect(venue).toContain('flex: none')
})

/**
 * 没有国家这一回事的行（期权到期的辖区 `GLB`）：国家位**留空**（PRD §2①）。
 *
 * 判据在共享 helper 里（`calendarCountryLabel`），这条断的是**卡片真的走了它**——卡片自己再补一段
 * `?? 未知国家` 的话，「GLB」或「未知国家」就会印在这一格上，而当日列表与抽屉是另一套。
 */
it('leaves the country cell blank on a row that has no country, instead of printing the code', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [expiryRow({ countryCode: 'GLB' })], upcoming: [], state: 'available' }}
    state="ready" sourcesState="available" calendarExtras={{ today: '2026-10-13' }}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.querySelector('[data-country]')?.textContent).toBe('')
  // 也不许造一个「全球」出来，更不许把码印给读者。
  expect(host.textContent).not.toContain('GLB')
  expect(host.textContent).not.toContain('全球')
  host.remove()
})

/**
 * 「只读这一份」：卡片是纯展示——到期值来自 props 里的 `calendarExtras.optionsExpiry`（同一次月读），
 * 自己不读库、不新开 IPC。这条按**源码**核，注释不算数。
 */
it('reads the expiry from the props it was given, and never from a second read', () => {
  const source = readFileSync(resolve(process.cwd(), 'capabilities/event-watch/ui/calendar/MarketCalendarCard.tsx'), 'utf8')
  // 只许 `import type`（类型不影响运行期）；取值入口一个都不许出现在卡片里。
  expect(source).not.toMatch(/import \{[^}]*\} from '\.\/useCalendarCardData'/u)
  for (const forbidden of ['readMarketCalendarMonth', 'marketCalendarClient', 'macroEconomicCalendarClient']) {
    expect(source.includes(forbidden), forbidden).toBe(false)
  }
  expect(source).toContain('calendarExtras?.optionsExpiry')
})

it('replaces the three readings with the verdict when the surprise is statable', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({ kind: 'released-changed', at: '2026-10-11T06:00:00.000Z', actual: '3.4%', previous: '3.4%', consensus: '3.1%',
    surprise: { direction: 'beat', value: 0.2999999999999998, unit: 'pp', reason: null } })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)

  const firstRow = host.querySelector('.mi-calendar-card__row')!
  expect(firstRow.querySelector('.mi-calendar-card__row-value')).toBeNull()
  expect(firstRow.querySelector('[data-calendar-surprise="beat"]')?.textContent).toBe('超预期 +0.3 个百分点')
  // The values are not printed anywhere on the card once the verdict states the difference.
  expect(host.textContent).not.toContain('实际值 3.4%')
  expect(host.textContent).not.toContain('市场预期 3.1%')
  expect(host.textContent).not.toContain('前值 3.4%')
})

it('names the event and its values in the reader language, not the conclusion language', async () => {
  const english = calendarText('en-US')
  const host = await render(<MarketCalendarCard projection={{ today: [row({ titleKey: 'cpi', actual: '1.2%', previous: '-0.7%', consensus: '0.9%', kind: 'released-changed' })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={english} />)
  expect(host.textContent).toContain(english.title)
  expect(host.textContent).toContain('CPI')
  expect(host.textContent).toContain('Actual 1.2%')
  expect(host.textContent).toContain('Previous -0.7%')
  expect(host.textContent).toContain('Expectation 0.9%')
  expect(host.textContent).not.toContain('实际值')
  expect(host.textContent).not.toContain('前值')
  expect(host.textContent).not.toContain('消费者物价指数')
})

it('reports an empty window instead of rendering nothing', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [], upcoming: [], state: 'empty'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  // 空态句改成「最新一天没有已公布的一级/二级指标」（用户 2026-12-02）：这块现在只讲已公布。
  expect(host.textContent).toContain(text.emptyLatest)
})

it('reports a readable failure behind the veil and offers a retry', async () => {
  // 卡内读不到 = 遮罩一句「暂时读不到」+ 一颗「再试一次」（卡框还留着）；整页不可用才走 StateView。
  const onRefresh = vi.fn()
  const host = await render(<MarketCalendarCard state="error" projection={{ today: [], upcoming: [], state: 'empty'}}
    onOpenCalendar={() => undefined} onRefresh={onRefresh} text={text} />)
  const veil = host.querySelector('.mi-source-veil')
  expect(veil?.getAttribute('data-state')).toBe('unreadable')
  expect(veil?.textContent).toContain(productText['zh-CN'].pages.intelligence.portal.data.temporarilyUnavailable)
  const buttons = [...(veil?.querySelectorAll('button') ?? [])]
  expect(buttons).toHaveLength(1)
  expect(buttons[0]?.textContent).toBe(productText['zh-CN'].pages.intelligence.portal.data.retry)
  await act(async () => buttons[0]!.click())
  expect(onRefresh).toHaveBeenCalledTimes(1)
})

it('copies a row instead of navigating, and keeps the calendar action for the month', async () => {
  const written: string[] = []
  // happy-dom exposes `clipboard` as a getter-only property, so it is defined rather than assigned.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { written.push(value) } } })
  const onOpenCalendar = vi.fn()
  const host = await render(<MarketCalendarCard projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={onOpenCalendar} onRefresh={() => undefined} text={text} />)
  // Rows are text to copy, not links: there is no row callback any more.
  await act(async () => host.querySelector<HTMLButtonElement>('[data-calendar-row-action="copy"] button')!.click())
  expect(written).toEqual(['10-13 12:30 经济指标 消费者物价指数（CPI）'])
  expect(onOpenCalendar).not.toHaveBeenCalled()
  /**
   * 卡头那颗「打开经济日历」已删（用户 2026-11-19）：每行都有「在日历中打开该事件」，
   * 右侧栏也有切换入口，卡头再挂一个是重复。这里断言它不再渲染——
   * 哪天有人把它加回来，这条当场红。
   */
  const openLabel = resolveProductTextKey('zh-CN', 'pages.intelligence.portal.calendarCard.openCalendar')
  expect(host.querySelector(`button[aria-label="${openLabel}"]`)).toBeNull()
})

it('hands a selected row to the caller as the agent context, and a copy click does not select', async () => {
  const onSelectEvent = vi.fn()
  const written: string[] = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { written.push(value) } } })
  const host = await render(<MarketCalendarCard onRefresh={() => undefined} projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onSelectEvent={onSelectEvent} selectedEventKey="US.CPI.RELEASE.2026-M10" text={text} />)
  const line = host.querySelector<HTMLElement>('[data-calendar-card-row]')!
  expect(line.getAttribute('aria-pressed')).toBe('true')
  expect(line.getAttribute('data-selected')).toBe('true')
  await act(async () => line.click())
  expect(onSelectEvent).toHaveBeenCalledWith('US.CPI.RELEASE.2026-M10', '10-13 12:30 经济指标 消费者物价指数（CPI）', '2026-10')
  // Copying a row must not disturb the selection it is sitting in.
  await act(async () => host.querySelector<HTMLButtonElement>('[data-calendar-row-action="copy"] button')!.click())
  expect(written).toHaveLength(1)
  expect(onSelectEvent).toHaveBeenCalledTimes(1)
})

it('opens the whole calendar at one row without disturbing the selection', async () => {
  const onOpenEventInCalendar = vi.fn()
  const onSelectEvent = vi.fn()
  const host = await render(<MarketCalendarCard onRefresh={() => undefined} projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onOpenEventInCalendar={onOpenEventInCalendar} onSelectEvent={onSelectEvent} text={text} />)

  // A row click selects the event as the agent's context; the calendar jump is a separate control.
  await act(async () => host.querySelector<HTMLButtonElement>('[data-calendar-row-action="open-event"] button')!.click())
  expect(onOpenEventInCalendar).toHaveBeenCalledWith('US.CPI.RELEASE.2026-M10', '2026-10')
  expect(onSelectEvent).not.toHaveBeenCalled()
})

it('offers no calendar jump when the card has no such action to hand over', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.querySelector('[data-calendar-row-action="open-event"]')).toBeNull()
})

it('is keyboard selectable, because a row that selects must be reachable without a mouse', async () => {
  const onSelectEvent = vi.fn()
  const host = await render(<MarketCalendarCard onRefresh={() => undefined} projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onSelectEvent={onSelectEvent} text={text} />)
  const line = host.querySelector<HTMLElement>('[data-calendar-card-row]')!
  await act(async () => { line.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })) })
  expect(onSelectEvent).toHaveBeenCalledTimes(1)
})

it('says which row is waiting for its value, and only that row', async () => {
  // 读者 2026-10-16：已到发布时刻、值没到，要能看出是**哪一个**在等。标记落在那条事件自己的行上。
  const host = await render(<MarketCalendarCard projection={{ today: [
    row({ titleKey: 'core-cpi', awaitingData: true }),
    row({ eventKey: 'other', titleKey: 'cpi' })
  ], state: 'available', upcoming: [] }}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  const markers = [...host.querySelectorAll('[data-calendar-card-waiting]')]
  expect(markers).toHaveLength(1)
  expect(markers[0]!.textContent).toBe(text.awaitingData)
  const waitingRow = markers[0]!.closest('li')!
  const rows = [...host.querySelectorAll('li')]
  expect(rows.indexOf(waitingRow)).toBe(0)
  expect(waitingRow.textContent).toContain('核心 CPI')
  expect(rows[1]!.querySelector('[data-calendar-card-waiting]')).toBeNull()
})

/**
 * 「±30 分」反应（原型 ④）：已公布的行下面那一行 QQQ/BTC/ETH/美元。
 *
 * 它是行情事实，不是判断——数字用跨资产面板同一套格式（`crossAssetSignedValue`），所以表格里写
 * 「+0.31%」的地方，这里也是同一串字符。
 */
it('shows the ±30 minute reaction of the four lines on a released row', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({ kind: 'released-changed', actual: '0.3%', previous: '0.1%', reaction: { index: -0.12, btc: -0.18, eth: -0.21, dxy: 0.14 } })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  const line = host.querySelector('[data-calendar-card-reaction]')
  // The reaction starts on the content column and may run to the card's right edge.
  expect(line?.closest('.mi-calendar-card__row')).not.toBeNull()
  expect(line?.textContent).not.toContain('±30')
  // The window is explained on hover by the same styled tooltip the agent controls use, not a
  // native title (which is slow and brings the question-mark cursor).
  await act(async () => { line?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
  // 条件是「提示出现」，不是「等 300ms」：轮询一成立就返回，上限由 `vi.waitFor` 自己兜住。
  // 真等一段固定时长在慢机器上会红、在快机器上白等，也是「同一提交两次跑结果不一致」的来源。
  await vi.waitFor(() => { expect(document.body.textContent).toContain(text.reactionHint) })
  expect(line?.textContent).toContain('QQQ')
  expect(line?.textContent).toContain('−0.12%')
  expect(line?.textContent).toContain('BTC')
  expect(line?.textContent).toContain('−0.18%')
  expect(line?.textContent).toContain('ETH')
  expect(line?.textContent).toContain('−0.21%')
  // The dollar is a macro-proxy curve, not one of the three collected symbols.
  expect(line?.textContent).toContain(text.dxy)
  expect(line?.textContent).toContain('+0.14%')
  // No statable surprise on this row, so its readings stay above the reaction.
  expect(host.textContent).toContain('实际值 0.3%')
})

it('prints only the lines that answered, and nothing at all when none did', async () => {
  const partial = await render(<MarketCalendarCard projection={{ today: [row({ kind: 'released-changed', reaction: { index: 0.31, btc: null, eth: 0.28, dxy: 0 } })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  const line = partial.querySelector('[data-calendar-card-reaction]')
  expect(line?.textContent).toContain('+0.31%')
  expect(line?.textContent).toContain('+0.28%')
  expect(line?.textContent).not.toContain(text.dxy)
  // 那一条没答出来的线连名字都不印：印个名字配「—」只会让读者以为它是 0。
  expect(line?.textContent).not.toContain('BTC')

  const none = await render(<MarketCalendarCard projection={{ today: [row({ kind: 'released-changed' })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(none.querySelector('[data-calendar-card-reaction]')).toBeNull()
  // 还没发布的行没有反应可看。
  const upcoming = await render(<MarketCalendarCard projection={{ today: [row({ kind: 'upcoming', reaction: { index: 0.31, btc: 0.22, eth: 0.28, dxy: 0.05 } })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(upcoming.querySelector('[data-calendar-card-reaction]')).toBeNull()
})

it('states a beat with its presentation unit, in the reader language', async () => {
  const released = (language: 'zh-CN' | 'en-US') => render(<MarketCalendarCard onRefresh={() => undefined} projection={{ today: [row({
    kind: 'released-changed', actual: '3.4%', consensus: '3.1%',
    surprise: { direction: 'beat', value: 0.2999999999999998, unit: 'pp', reason: null }
  })], upcoming: [], state: 'available'}} onOpenCalendar={() => undefined} text={calendarText(language)} />, language)

  const chinese = await released('zh-CN')
  const chip = chinese.querySelector('[data-calendar-surprise="beat"]')
  expect(chip?.textContent).toBe('超预期 +0.3 个百分点')
  // The verdict lives on its own line; the readings are hidden, not duplicated.
  expect(chinese.querySelector('.mi-calendar-card__row-value')).toBeNull()

  const english = await released('en-US')
  const englishChip = english.querySelector('[data-calendar-surprise="beat"]')
  expect(englishChip?.textContent).toBe('Above expectation +0.3pp')
})

it('does not repeat "no consensus" as a badge; the readings already say it', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({
    kind: 'released-changed', actual: '3.4%', consensus: null,
    surprise: { direction: 'consensus-unavailable', value: null, unit: null, reason: 'missing-consensus' }
  })], upcoming: [], state: 'available'}} onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)

  expect(host.querySelector('[data-calendar-surprise]')).toBeNull()
  expect(host.querySelector('.mi-calendar-card__row-value')?.textContent).toContain('实际值 3.4%')
  expect(host.textContent).not.toContain(text.surprise.unavailable)
})

it('says the difference is not comparable when both values exist but cannot be compared', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({
    kind: 'released-changed', actual: '250K', consensus: '240K',
    surprise: { direction: 'consensus-unavailable', value: null, unit: null, reason: 'non-numeric' }
  })], upcoming: [], state: 'available'}} onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)

  // Here the readings exist but no difference can be stated, so the badge explains why.
  expect(host.querySelector('.mi-calendar-card__row-value')?.textContent).toContain('实际值 250K')
  const chip = host.querySelector('[data-calendar-surprise="unavailable"]')
  expect(chip?.textContent).toBe(text.surprise.notComparable)
  expect(chip?.textContent).not.toMatch(/[\d—−]/)
})

it('calls an in-line release in line without adding a zero difference', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({
    kind: 'released-changed', actual: '3.1%', consensus: '3.1%',
    surprise: { direction: 'inline', value: 0, unit: 'pp', reason: null }
  })], upcoming: [], state: 'available'}} onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)

  const chip = host.querySelector('[data-calendar-surprise="inline"]')
  expect(chip?.textContent).toBe(text.surprise.inline)
  expect(chip?.textContent).not.toMatch(/\d/)
})

it('copies the surprise with the row, and gives an upcoming row no surprise at all', async () => {
  const written: string[] = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { written.push(value) } } })
  const host = await render(<MarketCalendarCard projection={{ today: [row({
    kind: 'released-changed', actual: '165', consensus: '150',
    surprise: { direction: 'beat', value: 10.000000000000002, unit: 'relative-percent', reason: null }
  }), row({ eventKey: 'upcoming' })], upcoming: [], state: 'available'}} onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)

  await act(async () => host.querySelector<HTMLButtonElement>('[data-calendar-row-action="copy"] button')!.click())
  expect(written[0]).toContain('超预期 +10%')
  // The clipboard mirrors the row: no readings when the verdict replaced them.
  expect(written[0]).not.toContain('实际值 165')
  expect(written[0]).not.toContain('市场预期 150')
  // Only the released row carries a verdict; a scheduled event has nothing to compare yet.
  expect(host.querySelectorAll('[data-calendar-surprise]')).toHaveLength(1)
})

it('scrolls only the rows: the header stays outside the scroll region', async () => {
  const host = await render(<MarketCalendarCard projection={{ today: [row({ kind: 'released-changed' }), row({ eventKey: 'later' })], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)

  const body = host.querySelector('.mi-calendar-card__body')
  expect(body).not.toBeNull()
  // The title and the calendar action sit in the card's own header, not inside the scroller.
  expect(body!.querySelector('header')).toBeNull()
  expect(host.querySelector('.mi-calendar-card > header h2')?.textContent).toBe(text.title)
  // Everything that can grow with the schedule is inside it, sections included.
  expect(body!.querySelectorAll('[data-calendar-card-row]')).toHaveLength(2)
  // 只剩「最近已公布」一节（待发布整段已撤，用户 2026-12-02）。
  expect(body!.querySelectorAll('.mi-calendar-card__section')).toHaveLength(1)
  // The card clips; the body owns the scrollbar, so the header cannot scroll away with the rows.
  expect(styles).toContain('.mi-calendar-card { display: flex; flex-direction: column; min-height: 0; overflow: hidden;')
  const bodyStart = styles.indexOf('.mi-calendar-card__body {')
  const bodyRule = styles.slice(bodyStart, styles.indexOf('}', bodyStart))
  expect(bodyRule).toContain('overflow: auto')
  expect(bodyRule).toContain('min-height: 0')
})

it('styles the verdict as a coloured badge, with the direction distinguishable', () => {
  const beat = styles.slice(styles.indexOf(".mi-calendar-card__row-surprise[data-calendar-surprise='beat']"))
  const miss = styles.slice(styles.indexOf(".mi-calendar-card__row-surprise[data-calendar-surprise='miss']"))
  expect(beat).toContain('background: color-mix')
  expect(beat).toContain('var(--accent)')
  expect(miss).toContain('var(--danger)')
  expect(styles).toContain('font-weight: 650')
  expect(styles).toContain('.mi-calendar-card__row-reaction { display: flex; grid-column: 2 / -1; flex-wrap: wrap;')
  // The row keeps the metadata rail; the gutter is deliberate, not an empty time column.
  expect(styles).toContain('.mi-calendar-card__row { display: grid; grid-template-columns: 84px minmax(0, 1fr) auto;')
  expect(styles).toContain('.mi-calendar-card__row-when { display: flex; grid-row: 1 / span 2; flex-direction: column; align-items: flex-end;')
  expect(styles).toContain('border-right: 1px solid color-mix')
  // The rail covers the reaction row too; the reaction sits 5px under the event stack, not a full gap below.
  expect(styles).toContain('gap: 0 10px')
  expect(styles).toContain('margin-top: 5px')
})

it('keeps the category tag inside the 84px rail instead of letting the card clip it', () => {
  // The tag is right-aligned in a fixed rail. With `white-space: nowrap` a longer English label
  // overflowed to the left, past the card edge, where `overflow: auto` cut its first letters off.
  const start = styles.indexOf('.mi-calendar-card__row-kind {')
  const rule = styles.slice(start, styles.indexOf('}', start))
  expect(rule).toContain('max-width: 100%')
  expect(rule).toContain('text-align: right')
  expect(rule).not.toContain('white-space: nowrap')
})

// An empty released section must say which window it is empty for. Blank space reads as "the
// feature is broken"; «no released events in the last 3 days» is a fact the reader can act on.
it('renders no empty section sentence when nothing was released', async () => {
  // 用户 2026-11-19：某小节没有内容就整节不渲染，不留一行讲空话。
  const projection = { today: [row()], upcoming: [], state: 'available' as const }
  const props = { projection, onOpenCalendar: () => undefined, onRefresh: () => undefined, text }
  const host = await render(<MarketCalendarCard state="ready" {...props} />)
  expect(host.textContent).not.toContain('没有已公布的事件')
  // 有内容的那一节照常渲染。
  expect(host.querySelector('[data-calendar-card-row]')).not.toBeNull()
})

it('keeps the section silent in English too when nothing was released', async () => {
  const projection = { today: [row()], upcoming: [], state: 'available' as const }
  const props = { projection, onOpenCalendar: () => undefined, onRefresh: () => undefined }
  const en = await render(<MarketCalendarCard state="ready" {...props} text={calendarText('en-US')} />, 'en-US')
  expect(en.textContent).not.toContain('No released events in the last 3 days.')
})

it('drops that line as soon as one release is listed', async () => {
  const released = row({ eventKey: 'released', kind: 'released-changed', actual: '1.2%', previous: '1.0%' })
  const host = await render(<MarketCalendarCard projection={{ today: [released], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.textContent).not.toContain('没有已公布的事件')
})

it('opens on loading, never on the failure state, before the first read answers', async () => {
  const host = await render(<MarketCalendarCard state="loading" projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.textContent).toContain(text.loading)
  expect(host.querySelector('.state-view--error')).toBeNull()
  expect(host.textContent).not.toContain(text.unavailable)
  // A projection handed in while loading must not leak its rows onto the first frame.
  expect(host.querySelector('[data-calendar-card-row]')).toBeNull()
})

it('shows the unreadable veil with a retry only after the read actually failed', async () => {
  const onRefresh = vi.fn()
  const host = await render(<MarketCalendarCard state="error" projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={onRefresh} text={text} />)
  const veil = host.querySelector('.mi-source-veil')
  expect(veil?.getAttribute('data-state')).toBe('unreadable')
  // 卡框还在；读失败时不再另起一个平台错误面板（卡内这一格的表达是遮罩那一句）。
  expect(host.querySelector('.mi-calendar-card__body')).not.toBeNull()
  expect(host.querySelector('.state-view--error')).toBeNull()
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('.mi-source-veil button')]
  expect(buttons).toHaveLength(1)
  await act(async () => buttons[0]!.click())
  expect(onRefresh).toHaveBeenCalledTimes(1)
})

it('keeps the previous rows and says they are previous when a refresh failed', async () => {
  const host = await render(<MarketCalendarCard state="ready" stale projection={{ today: [row()], upcoming: [], state: 'available'}}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  expect(host.querySelector('[data-calendar-card-stale]')?.textContent).toBe(text.staleNotice)
  // The rows stay: a failed refresh is not a reason to blank a card that already has readings.
  expect(host.querySelectorAll('[data-calendar-card-row]').length).toBeGreaterThan(0)
  expect(host.querySelector('.state-view--error')).toBeNull()
})

/**
 * 筛选口径写在标题旁的 ⓘ 里（用户 2026-11-19）：名单筛的是「一二级指标 + 高重要性事件」。
 * 原来那句「另有 N 条未标级」在这个规则下分母不成立，**整句删掉**——不留一个算不对的数。
 */
it('explains the filter in the ⓘ by the title instead of a leftover count', async () => {
  const host = await render(<MarketCalendarCard state="ready"
    projection={{ today: [row()], upcoming: [], state: 'available' }}
    onOpenCalendar={() => undefined} onRefresh={() => undefined} text={text} />)
  // 那句旧文案不再出现（连同它的容器）。
  expect(host.querySelector('[data-calendar-card-unscored]')).toBeNull()
  expect(host.textContent).not.toContain('未标级')
  // ⓘ 挂在标题上：说明这份名单筛的是什么。
  const header = host.querySelector('header')!
  expect(header.querySelector('button')).not.toBeNull()
  expect(text.filterNote).toContain('一二级指标')
})
