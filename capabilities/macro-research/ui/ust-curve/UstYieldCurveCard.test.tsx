// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import { macroRatesSnapshotPublicPolicy } from '@capabilities/macro-research/browser'
import type { MacroRatesReading, MacroRatesSnapshotView } from '@capabilities/macro-research/browser'
import { UstYieldCurveCard } from '@capabilities/macro-research/ui'
import { ustRowLinks, type UstRowLink } from '@capabilities/macro-research/ui'
import type { UstRowId } from '@capabilities/macro-research/ui'

const series = macroRatesSnapshotPublicPolicy.series
const UST_KEY = 'pages.intelligence.portal.dashboard.ustCurve.'
const UST_COPY: Readonly<Record<string, string>> = Object.freeze({
  'rows.3m': '3M', 'rows.2y': '2Y', 'rows.5y': '5Y', 'rows.10y': '10Y', 'rows.30y': '30Y',
  'rows.10y2y': '10Y−2Y', 'rows.10y3m': '10Y−3M',
  'rows.real': '10Y 实际利率', 'rows.breakeven': '10Y 通胀补偿',
  'templates.basisPoints': '{value}bp', 'templates.percent': '{value}%',
  'signs.plus': '+', 'signs.minus': '−', 'signs.zero': '0',
  rowLinkAria: '{tenor} · 在 {venue} 查看行情',
  'venue.cnbc': 'CNBC', 'venue.fred': 'FRED',
  notConnected: '未接入', unreadableOne: '暂时读不到', dash: '—'
})
const copy = (key: string): string => key.startsWith(UST_KEY) ? (UST_COPY[key.slice(UST_KEY.length)] ?? key) : key
const t = (key: string): string => copy(`pages.intelligence.portal.dashboard.ustCurve.${key}`)
function window(count: number, valueAt: (index: number) => number, start = '2026-01-02') {
  const days: string[] = []
  const cursor = new Date(`${start}T00:00:00.000Z`)
  while (days.length < count) {
    const weekday = cursor.getUTCDay()
    if (weekday !== 0 && weekday !== 6) days.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return days.map((period, index) => ({ period, value: valueAt(index) }))
}

function reading(seriesId: string, points = window(30, (index) => 4 + index / 100)): MacroRatesReading {
  const last = points[points.length - 1]!
  return {
    seriesId,
    metricKey: (macroRatesSnapshotPublicPolicy.metricKeys as Record<string, string>)[seriesId]!,
    actual: last.value,
    period: last.period,
    window: points
  }
}

type AvailableView = Extract<MacroRatesSnapshotView, { state: 'available' | 'empty' }>

function fullSnapshot(overrides: Partial<AvailableView> = {}): MacroRatesSnapshotView {
  return {
    state: 'available', asOf: '2026-11-22T00:00:00.000Z', caveats: ['official-daily-close'], spreads: [],
    readings: [
      reading(series.us3m, window(30, () => 4.3)),
      reading(series.us2y, window(30, () => 4.1)),
      reading(series.us5y, window(30, () => 4.2)),
      reading(series.us10y, window(30, (index) => 4 + index / 100)),
      reading(series.us30y, window(30, () => 4.5)),
      reading(series.real10y, window(30, () => 1.9)),
      reading(series.breakeven10y, window(30, () => 2.4))
    ],
    ...overrides
  }
}

function mount(overrides: Partial<Parameters<typeof UstYieldCurveCard>[0]> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const element = (next: Partial<Parameters<typeof UstYieldCurveCard>[0]>) => createElement(UstYieldCurveCard, {
    snapshot: fullSnapshot(), state: 'ready' as const, resolveText: copy,
    onRefresh: () => undefined, onEnableSource: () => undefined, ...next
  })
  act(() => root.render(element(overrides)))
  return {
    host,
    rerender: (next: Partial<Parameters<typeof UstYieldCurveCard>[0]>) => act(() => root.render(element(next))),
    unmount: () => act(() => root.unmount())
  }
}

const cells = (host: HTMLElement, selector: string) => [...host.querySelectorAll<HTMLElement>(selector)]
const text = (node: Element | null | undefined) => node?.textContent ?? ''

describe('国债收益率卡', () => {
  it('draws the nine-row table with the newest column plus four change windows', () => {
    const { host, unmount } = mount()
    const table = host.querySelector('table')
    expect(table?.getAttribute('aria-label')).toBe(t('tableAria'))

    const headers = cells(host, 'thead th').map(text)
    expect(headers).toEqual([t('colName'), t('colLatest'), t('colChange'), t('windows.d1'), t('windows.w1'), t('windows.m1'), t('windows.y1')])
    expect(cells(host, 'tbody th').map((cell) => text(cell.firstChild as Element | null))).toEqual([
      '3M', '2Y', '5Y', '10Y', '30Y', '10Y−2Y', '10Y−3M', '10Y 实际利率', '10Y 通胀补偿'
    ])

    // 变化格里只有数字与符号：没有 %、没有 bp。
    const change = cells(host, 'tbody td[data-direction]')
    expect(change.length).toBeGreaterThan(0)
    for (const cell of change) expect(text(cell)).toMatch(/^(0|[+−]\d+)$/)
    // 最新列一律中性：它不带方向属性。
    const latest = cells(host, 'tbody tr > td:nth-child(2)')
    expect(latest.length).toBe(9)
    for (const cell of latest) expect(cell.hasAttribute('data-direction')).toBe(false)
    unmount()
  })

  it('colours a change by direction and leaves zero uncoloured', () => {
    const { host, unmount } = mount()
    const directions = cells(host, 'tbody td[data-direction]').map((cell) => cell.getAttribute('data-direction'))
    expect(new Set(directions)).toEqual(new Set(['1', '0']))
    unmount()
  })

  it('says 未接入 only when the series is not admitted, and 暂时读不到 when it is admitted but absent', () => {
    const { host, unmount } = mount({
      snapshot: fullSnapshot({ readings: [reading(series.us10y)] }),
      admittedSeriesIds: [series.us10y, series.us2y]
    })
    const table = text(host.querySelector('table'))
    expect(table).toContain(t('unreadableOne'))
    expect(table).toContain(t('notConnected'))
    unmount()
  })

  it('leaves a spread empty with the reason in its accessible name', () => {
    // 10Y 在 1 月那一批交易日，2Y 在 5 月那一批：两条腿都在，但两段窗口没有共同的交易日。
    const { host, unmount } = mount({
      snapshot: fullSnapshot({ readings: [reading(series.us10y), reading(series.us2y, window(30, () => 4.1, '2026-05-01'))] })
    })
    const rowFor = (name: string) => cells(host, 'tbody tr').find((row) => text(row.querySelector('th')) === name)!
    // 10Y−2Y：没有共同的交易日 → 日期不一致。
    const spread2y = cells(rowFor('10Y−2Y'), 'td[aria-label]')
    expect(spread2y.length).toBe(5)
    expect(spread2y[0]?.getAttribute('aria-label')).toBe(t('dashLegsDiffer'))
    // 10Y−3M：这次没有 3M 那条腿 → 原因点名那条腿。
    const spread3m = cells(rowFor('10Y−3M'), 'td[aria-label]')
    expect(spread3m.length).toBe(5)
    expect(spread3m[0]?.getAttribute('aria-label')).toBe(t('dashLegMissing').replace('{leg}', '3M'))
    expect(text(spread3m[0])).toBe(t('dash'))
    unmount()
  })

  it('keeps the as-of out of every row, including the one series that prints a day later', () => {
    // 真实库 2026-11-22 的样子（`macro_market_points` 逐条查过）：16 条收益率都在 11-19，
    // 三条通胀预期（T5YIE / T10YIE / T5YIFR）在 11-20——它们本来就晚一天发布。
    // 行内那行「截至 …」已经删掉（用户 2026-11-24：它把别的内容挤掉；新鲜度在卡片底部那行说就够了）。
    const at = (seriesId: string, days: readonly [string, string], values: readonly [number, number]) =>
      reading(seriesId, [{ period: days[0], value: values[0] }, { period: days[1], value: values[1] }])
    const { host, unmount } = mount({
      snapshot: fullSnapshot({
        readings: [
          at(series.us3m, ['2026-11-13', '2026-11-19'], [4.3, 4.31]),
          at(series.us2y, ['2026-11-13', '2026-11-19'], [4.1, 4.12]),
          at(series.us5y, ['2026-11-13', '2026-11-19'], [4.2, 4.22]),
          at(series.us10y, ['2026-11-13', '2026-11-19'], [4.3, 4.33]),
          at(series.us30y, ['2026-11-13', '2026-11-19'], [4.5, 4.52]),
          at(series.real10y, ['2026-11-13', '2026-11-19'], [1.9, 1.92]),
          at(series.breakeven10y, ['2026-11-13', '2026-11-20'], [2.4, 2.41])
        ]
      })
    })
    // 行内不再有任何 as-of：那一格元素根本不存在（结构断言，不借任何文案键当锚）。
    expect(cells(host, '.mi-ust__row-as-of')).toHaveLength(0)
    unmount()
  })

  it('draws no footer strip under the card, and leaves no empty placeholder in its place', () => {
    // 用户 2026-11-27 定「整行删掉」：观测日 / 滞后 / 来源 / 时区 / 归一基准日那一整条都不再画，
    // 而且不能拿一个空 `<p>` 或空行替它占位。卡面确实因此不再说数据截至哪天、也不说滞后——这是
    // 用户接受的代价，不是漏做。
    const { host, unmount } = mount()
    expect(host.querySelector('.mi-ust__foot')).toBeNull()
    expect(host.querySelectorAll('.mi-ust p')).toHaveLength(0)
    // 卡的数据区只有两块：左边的表、右边的图。第三块（页脚）不能以任何形式回来。
    const body = host.querySelector('.mi-ust__body')!
    expect([...body.children].map((node) => node.className))
      .toEqual(['mi-ust__table-col', 'mi-ust__chart-col'])
    unmount()
  })

  it('writes a dash for a window the series is too short for, and says why in the accessible name', () => {
    const { host, unmount } = mount()
    const short = cells(host, 'tbody td[data-unavailable="true"][aria-label]')
      .filter((cell) => cell.getAttribute('aria-label') === t('dashShort'))
    expect(short.length).toBeGreaterThan(0)
    expect(text(short[0])).toBe(t('dash'))
    unmount()
  })

  it('draws five tenor lines, never the spreads or the real yield, and offers both axis readings', () => {
    const { host, unmount } = mount()
    expect(cells(host, 'path.mi-ust__line').map((path) => path.getAttribute('data-tenor')))
      .toEqual(['3m', '2y', '5y', '10y', '30y'])
    // 默认是「起点归一」（用户 2026-11-24）：归一模必有 0 线，读屏名也是归一那一句。
    expect(host.querySelector('.mi-ust__zero')).not.toBeNull()
    expect(host.querySelector('svg.mi-ust__svg')?.getAttribute('aria-label')).toBe(t('ariaNormalized'))

    const level = cells(host, '.segmented__item').find((item) => text(item) === t('mode.level'))
    expect(level).toBeTruthy()
    act(() => { level!.click() })
    // 切到收益率：0 线消失，读屏名换成水平值那一句。
    expect(host.querySelector('.mi-ust__zero')).toBeNull()
    expect(host.querySelector('svg.mi-ust__svg')?.getAttribute('aria-label')).toBe(t('ariaLevel'))
    unmount()
  })

  it('drops the "纵轴" label: the two options already say what they switch', () => {
    const { host, unmount } = mount()
    const tools = text(host.querySelector('.mi-ust__chart-tools'))
    // 断渲染结果，不断文案表：键还在表里（`axisLabel`），只是这一处不再画它。
    expect(t('axisLabel')).not.toBe('')
    expect(tools).not.toContain(t('axisLabel'))
    // 「曲线」那一组不动；两组控件都还在，模式两档、周期四档，没有空槽。
    expect(tools).toContain(t('curveLabel'))
    const groups = cells(host, '.mi-ust__chart-tools .segmented')
    expect(groups).toHaveLength(2)
    expect(cells(groups[0]!, '.segmented__item')).toHaveLength(2)
    expect(cells(groups[1]!, '.segmented__item')).toHaveLength(4)
    unmount()
  })

  it('drops the same label in the English copy', () => {
    const en = (key: string): string => `en-US:${key}`
    const { host, unmount } = mount({ resolveText: en })
    const tools = text(host.querySelector('.mi-ust__chart-tools'))
    const axis = en('pages.intelligence.portal.dashboard.ustCurve.axisLabel')
    const curve = en('pages.intelligence.portal.dashboard.ustCurve.curveLabel')
    expect(axis).not.toBe('')
    expect(tools).not.toContain(axis)
    expect(tools).toContain(curve)
    unmount()
  })

  it('hands the chart to a screen reader as one image, not as a keyboard trap', () => {
    const { host, unmount } = mount()
    const svg = host.querySelector('svg.mi-ust__svg')!
    // 数据就在旁边的表里；键盘用户不该被塞进一个只有视觉反馈的陷阱。
    expect(svg.getAttribute('role')).toBe('img')
    expect(svg.hasAttribute('tabindex')).toBe(false)
    expect(svg.getAttribute('aria-label')).toBe(t('ariaNormalized'))
    unmount()
  })

  it('opens on the from-start reading: the switch sits on it and the axis is bp', () => {
    const { host, unmount } = mount()
    // 选中态由切换器自己给（`aria-pressed`），不是靠样式猜的。
    const normalized = cells(host, '.segmented__item').find((item) => text(item) === t('mode.normalized'))!
    const level = cells(host, '.segmented__item').find((item) => text(item) === t('mode.level'))!
    expect(normalized.getAttribute('aria-pressed')).toBe('true')
    expect(level.getAttribute('aria-pressed')).toBe('false')

    // 纵轴刻度是基点（相对窗口起点的变化），不是百分数。
    const yTicks = cells(host, 'svg g text.mi-ust__axis').map(text)
    expect(yTicks.length).toBeGreaterThan(0)
    for (const tick of yTicks) expect(tick).toContain('bp')

    unmount()
  })

  it('flips the tooltip to the left of the last column, and the numbers follow the axis reading', () => {
    // 图框宽度在 happy-dom 里量不到（clientWidth 恒为 0），给一个真实宽度布局才铺得开。
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 240 })
    const { host, unmount } = mount()
    try {
      const svg = host.querySelector('svg.mi-ust__svg')!
      // 最右一列：绘图区右缘 = 容器右缘 800（2026-12-09 起不再留 16 的右槽，末点标签本来就向左长）；
      // 指针落在这里，十字线就在最后一根上。
      act(() => { svg.dispatchEvent(new MouseEvent('mousemove', { clientX: 800, bubbles: true })) })
      const tooltip = host.querySelector<HTMLElement>('[data-ust-tooltip]')!
      expect(tooltip).not.toBeNull()
      // 右边放不下（800 − 800 = 0 < 228）→ 翻到左侧 800 − 12 − 210 = 578，右缘 788 不越界。
      expect(tooltip.style.left).toBe('578px')
      expect(parseFloat(tooltip.style.left) + 210).toBeLessThanOrEqual(800 - 6)
      // 默认归一：牌上的数是 bp。
      const normalizedValues = cells(tooltip, 'b').map(text)
      expect(normalizedValues.length).toBeGreaterThan(0)
      for (const value of normalizedValues) expect(value).toContain('bp')

      // 切到收益率：同一列、同一位置，牌上的数换成百分数——牌跟着轴的读法走。
      const level = cells(host, '.segmented__item').find((item) => text(item) === t('mode.level'))!
      act(() => { level.click() })
      const next = host.querySelector<HTMLElement>('[data-ust-tooltip]')!
      expect(next.style.left).toBe('578px')
      const levelValues = cells(next, 'b').map(text)
      expect(levelValues.length).toBe(normalizedValues.length)
      for (const value of levelValues) expect(value).toMatch(/%$/)
    } finally {
      unmount()
      if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width)
      if (height) Object.defineProperty(HTMLElement.prototype, 'clientHeight', height)
    }
  })

  it('switches the curve window without touching a single table cell', () => {
    const { host, unmount } = mount()
    const before = text(host.querySelector('tbody'))
    const week = cells(host, '.segmented__item').find((item) => text(item) === t('periods.1w'))
    act(() => { week!.click() })
    expect(text(host.querySelector('tbody'))).toBe(before)
    unmount()
  })

  it('shows the platform states: loading, unreadable with retry, disabled with enable, empty without a fake action', () => {
    const loading = mount({ state: 'loading' })
    expect(loading.host.querySelector('[aria-busy="true"]')).not.toBeNull()
    loading.unmount()

    const failed = mount({ snapshot: { state: 'unavailable' }, state: 'unavailable' })
    expect(cells(failed.host, 'button').map(text)).toContain(copy('ui.state.action.retry'))
    failed.unmount()

    const disabled = mount({ sourceDisabled: true })
    expect(cells(disabled.host, 'button').map(text)).toContain(copy('ui.state.action.enable'))
    disabled.unmount()

    const empty = mount({ snapshot: fullSnapshot({ state: 'empty', readings: [], spreads: [] }) })
    const emptyBlock = empty.host.querySelector('[data-state="empty"]')
    expect(emptyBlock).not.toBeNull()
    // 空态里不给假按钮（标题行的刷新与说明是卡级的，不算空态的出口）。
    expect(cells(emptyBlock as HTMLElement, 'button')).toHaveLength(0)
    empty.unmount()
  })

  it('draws the rows an early read already returned and waits only inside the chart area', () => {
    // 2026-12-14 用户报「读数据那么费劲」：卡级「还在读」曾经等于整卡转圈，快照已经到了也不画。
    // 现在「没读完」只封住图区：表里已有的九行先出现，图自己转圈。
    const { host, unmount } = mount({ state: 'loading' })
    const table = host.querySelector('.mi-ust__table')
    expect(table).not.toBeNull()
    expect(host.querySelectorAll('.mi-ust__table tbody tr')).toHaveLength(9)
    // 表不在任何「正在读」的容器里（不许出现「表格被转圈包住」的旧形状）。
    expect(table!.closest('[aria-busy="true"]')).toBeNull()
    expect(host.querySelector('.mi-ust__chart-col [aria-busy="true"]')).not.toBeNull()
    expect(host.querySelector('svg.mi-ust__svg')).toBeNull()
    unmount()
  })

  it('still spins the whole card when there is nothing to draw yet', () => {
    // 还没拿到任何快照时不给空表：那会让读者以为「数据就是空的」。
    const { host, unmount } = mount({ state: 'loading', snapshot: undefined })
    expect(host.querySelector('.mi-ust__table')).toBeNull()
    expect(host.querySelector('.mi-ust__body')?.getAttribute('data-whole')).toBe('true')
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull()
    unmount()
  })

  it('asks the page to re-read the same snapshot from the refresh control', () => {
    const onRefresh = vi.fn()
    const { host, unmount } = mount({ onRefresh })
    const refresh = cells(host, 'button').find((button) => button.getAttribute('aria-label') === t('refresh'))
    expect(refresh).toBeTruthy()
    act(() => { refresh!.click() })
    expect(onRefresh).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('replaces only the chart with an empty state when the five tenors are missing but a decomposition is not', () => {
    // 规格第 13 张：五个期限全缺、实际利率还有数 → 表照留（那一行有数），只把图那一块换成空态。
    const { host, unmount } = mount({ snapshot: fullSnapshot({ readings: [reading(series.real10y)] }) })
    const table = host.querySelector('.mi-ust__table')
    expect(table).not.toBeNull()
    expect(text(table)).toContain('10Y 实际利率')
    // 整卡没有空态：这不是「没有数据」，只是曲线缺腿。
    expect(host.querySelector('.mi-ust__body > [data-state="empty"]')).toBeNull()
    expect(host.querySelector('.mi-ust__chart-col [data-state="empty"]')).not.toBeNull()
    expect(host.querySelector('svg.mi-ust__svg')).toBeNull()
    unmount()
  })
})

/**
 * 行名外链（用户 2026-11-27「行情优先」，界面设计与架构师已定形）。
 *
 * 九行**全部**可点，包括「未接入」「暂时读不到」那两行：点开是去外面看行情，与本地这次读没读到无关，
 * 所以那两行不加 `aria-disabled`、不变色、不挂「不可用」样式。锚点只包名字文字，不外扩到整格整行。
 */
describe('国债收益率卡的行名外链', () => {
  const names = ['3M', '2Y', '5Y', '10Y', '30Y', '10Y−2Y', '10Y−3M', '10Y 实际利率', '10Y 通胀补偿'] as const
  const ids: readonly UstRowId[] = ['3m', '2y', '5y', '10y', '30y', '10y2y', '10y3m', 'real', 'breakeven']
  const rowFor = (host: HTMLElement, name: string) =>
    cells(host, 'tbody tr').find((row) => text(row.querySelector('th')) === name)!
  const anchorFor = (host: HTMLElement, name: string) => rowFor(host, name).querySelector<HTMLAnchorElement>('th a')

  it('links all nine row names to their own quote page, with the name as the visible text', () => {
    const { host, unmount } = mount()
    const rows = cells(host, 'tbody tr')
    expect(rows).toHaveLength(9)
    rows.forEach((row, index) => {
      const id = ids[index]!
      const anchors = cells(row, 'th a')
      // 每行恰好一个锚点：行名旁边再多一个入口就是同一件事两个去处。
      expect(anchors, id).toHaveLength(1)
      const anchor = anchors[0] as HTMLAnchorElement
      expect(anchor.getAttribute('href'), id).toBe(ustRowLinks[id].url)
      // 浏览器解析后再比一次（`href` 会被规范化）。
      expect(anchor.href, id).toBe(new URL(ustRowLinks[id].url).href)
      // 可见文字就是行名本身：不加图标、不加箭头、不加后缀。
      expect(text(anchor), id).toBe(names[index])
      // 名字只当名字（用户 2026-11-27）：不加下划线、不挂箭头、不加后缀——锚点里没有任何元素子节点。
      expect(anchor.children, id).toHaveLength(0)
      // 锚点只包名字：`<th>` 里除了它没有别的东西。
      expect(row.querySelector('th')!.children, id).toHaveLength(1)
      expect(anchor.getAttribute('target'), id).toBe('_blank')
      expect(anchor.getAttribute('rel'), id).toBe('noreferrer')
    })
    unmount()
  })

  it('names the series it opens and the venue in the accessible name', () => {
    const { host, unmount } = mount()
    const venues = { '3m': 'venue.cnbc', '10y2y': 'venue.fred' } as const
    for (const [id, venueKey] of Object.entries(venues)) {
      const name = names[ids.indexOf(id as UstRowId)]!
      expect(anchorFor(host, name)?.getAttribute('aria-label'), id)
        .toBe(t('rowLinkAria').replace('{tenor}', name).replace('{venue}', t(venueKey)))
    }
    // 站点名两种语言都写原名，中文界面的读屏名里也必须是 CNBC / FRED。
    expect(t('venue.fred')).toBe('FRED')
    expect(t('venue.cnbc')).toBe('CNBC')
    unmount()
  })

  it('asks for a new window and never navigates the app in place', () => {
    // happy-dom 里没有 `window.open`，所以现场装一个可观察的替身，再用同一个口子断言「没被调用」。
    const open = vi.fn(() => null)
    Object.defineProperty(window, 'open', { configurable: true, writable: true, value: open })
    const before = document.URL
    const { host, unmount } = mount()
    try {
      const anchor = anchorFor(host, '10Y')!
      // 主窗 handler 一律 deny 并把这次 `_blank` 请求交给宿主 openExternal；这里既不能 window.open，
      // 也不能把应用本身导航走。
      act(() => { anchor.click() })
      expect(open).not.toHaveBeenCalled()
      expect(document.URL).toBe(before)
    } finally {
      unmount()
      Reflect.deleteProperty(window, 'open')
    }
  })

  it('keeps the link on rows that have no reading: 未接入 and 暂时读不到 are about this machine', () => {
    const { host, unmount } = mount({
      snapshot: fullSnapshot({ readings: [reading(series.us10y)] }),
      admittedSeriesIds: [series.us10y, series.us2y]
    })
    const table = text(host.querySelector('tbody'))
    expect(table).toContain(t('notConnected'))
    expect(table).toContain(t('unreadableOne'))
    for (const name of ['3M', '2Y']) {
      const anchor = anchorFor(host, name)
      expect(anchor, name).not.toBeNull()
      expect(anchor!.getAttribute('href')).toBe(ustRowLinks[name === '3M' ? '3m' : '2y'].url)
      // 不加「不可用」的语义与样式：名字不变色、也不标 aria-disabled。
      expect(anchor!.hasAttribute('aria-disabled'), name).toBe(false)
      expect(anchor!.className, name).toBe('mi-ust__row-link')
    }
    unmount()
  })

  it('falls back to plain text when the table has no entry for a row', () => {
    const partial: Record<string, UstRowLink> = { ...ustRowLinks }
    delete partial['10y']
    const { host, unmount } = mount({ rowLinks: partial as never })
    // 不猜 URL、不退回搜索页：名字退成纯文字。
    expect(anchorFor(host, '10Y')).toBeNull()
    expect(text(rowFor(host, '10Y').querySelector('th'))).toBe('10Y')
    // 其余八行照旧。
    expect(cells(host, 'tbody th a')).toHaveLength(8)
    unmount()
  })
})

/**
 * 警告灯（用户 2026-12-09：每张模块卡名字后面都要有）。四档按卡的真实状态算，不是拍：
 * 源关掉 / 还在读 → muted；整块读不到 → bad；读到但空或最新一条落后 ≥2 个交易日 → warn；正常 → ok。
 */
describe('kard heading 后面的警告灯', () => {
  const lightOf = (host: HTMLElement): HTMLElement | null => host.querySelector('[data-tone]')

  it('正常有读数：ok（最新一条就是最近一个交易日的收盘）', () => {
    // 夹具默认那批窗口停在 2 月、asOf 是 11 月——那本来就是旧数据（warn 才对），
    // 所以这里给一份「最新收盘 = 最近交易日」的快照。
    const fresh = {
      state: 'available', asOf: '2026-12-09T08:00:00.000Z',
      readings: [{ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 5.01, period: '2026-12-08', window: [{ period: '2026-12-08', value: 5.01 }] }],
      spreads: [], caveats: ['official-daily-close']
    }
    const { host } = mount({ snapshot: fresh as never })
    expect(lightOf(host)?.getAttribute('data-tone')).toBe('ok')
  })

  it('源被关掉：muted（不是 bad——读者自己关的，不是读不到）', () => {
    const { host } = mount({ sourceDisabled: true })
    expect(lightOf(host)?.getAttribute('data-tone')).toBe('muted')
  })

  it('整块读不到：bad', () => {
    const { host } = mount({ state: 'unavailable' })
    expect(lightOf(host)?.getAttribute('data-tone')).toBe('bad')
  })

  it('读到了但一条读数都没有：warn', () => {
    const { host } = mount({ snapshot: { state: 'empty', asOf: '2026-12-09T08:00:00.000Z', readings: [], spreads: [], caveats: [] } as never })
    expect(lightOf(host)?.getAttribute('data-tone')).toBe('warn')
  })

  it('最新一条落后两个交易日以上（源停更）：warn', () => {
    // 12-04 是周五；12-09 的 08:00Z 之前，最近收盘应是 12-08，落后 2 个交易日。
    const stale = {
      state: 'available', asOf: '2026-12-09T08:00:00.000Z',
      readings: [{ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 5.01, period: '2026-12-04', window: [{ period: '2026-12-04', value: 5.01 }] }],
      spreads: [], caveats: ['official-daily-close']
    }
    const { host } = mount({ snapshot: stale as never })
    expect(lightOf(host)?.getAttribute('data-tone')).toBe('warn')
  })
})
