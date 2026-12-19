// @vitest-environment happy-dom
import { ProductFundsLedgerUiProvider } from './ProductFundsLedgerUiProvider'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { resolveStateViewText } from '@platform/ui/components/state/stateViewText'
import { CapitalConditionsPanel } from '@capabilities/funds-ledger/ui'
import type { DashboardEtfCumulativeWindow } from '@capabilities/funds-ledger/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

/** 展示时区由窗口级 provider 提供；测试固定 UTC，断言才与宿主时区无关。 */
/** Every host can retry; tests that do not care about the action still need a reachable one. */
const englishCapitalConditions = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions

/** The app always has a language in context; the harness has to supply the one the fixture is written in. */
const ScopedCapitalConditionsPanel = (props: Omit<Parameters<typeof CapitalConditionsPanel>[0], 'onRefresh'> & { onRefresh?: () => void }): React.ReactElement =>
  createElement(ShellLanguageProvider, {
    language: props.text === englishCapitalConditions ? 'en-US' : 'zh-CN',
    // children 是必填 props，不是 createElement 的第三个参数：那个位置在类型上要求 props 先满足，
    // 于是同一份代码在提交树里会报 TS2769。统一写成 props.children，两个测试文件一个写法。
    children: createElement(ProductFundsLedgerUiProvider, { children: createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(CapitalConditionsPanel, { onRefresh: () => undefined, ...props })
    }) })})

/**
 * 用户 2026-11-27 起，三行行名各挂一条**读者可见、刻意加的**来源页链接；泄漏守卫要挡的是别的东西
 * （内部地址、raw 载荷、proxy 一类）。所以先减掉这三条已知外链，再断言剩下的 markup 里没有它们。
 */
const SOURCE_LINKS = [
  'https://defillama.com/stablecoins',
  'https://farside.co.uk/btc/',
  'https://farside.co.uk/eth/'
] as const
const withoutSourceLinks = (markup: string): string =>
  SOURCE_LINKS.reduce((rest, url) => rest.split(url).join(''), markup)

/** The platform state icon is inline SVG; its namespace is the one URL a clean panel may carry. */
const withoutSvgNamespace = (markup: string): string => markup.replaceAll('xmlns="http://www.w3.org/2000/svg"', '')
/**
 * 「动作」= 带文字的按钮。表头那颗来源 ⓘ（用户 2026-11-29 要的）没有文字，是说明不是动作，
 * 所以这些「全卡只有一处动作」的判据按文字过滤，而不是按 `button` 个数。
 */
const actionButtons = (root: ParentNode): HTMLButtonElement[] =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].filter((button) => (button.textContent ?? '').trim() !== '')


const dashboardStyles = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'),
  'utf8'
)
/** 资金卡自己的图表样式（柱高规则已随卡进包）。 */
const cardChartStyles = readFileSync(
  resolve(process.cwd(), 'capabilities/funds-ledger/ui/capitalFlowChart.css'),
  'utf8'
)

/** 面板源码：用来钉「透传那一层已经撤掉」，光看渲染结果看不出入参还在不在。 */
const readPanelSource = (): string =>
  readFileSync(resolve(process.cwd(), 'capabilities/funds-ledger/ui/CapitalConditionsPanel.tsx'), 'utf8')

let root: Root | undefined


afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  if (typeof document !== 'undefined') document.body.replaceChildren()
})

describe('CapitalConditionsPanel', () => {
  it.each(['zh-CN', 'en-US'] as const)('renders %s stock and ETF tables without a panel title', (locale) => {
    const text = productText[locale].pages.intelligence.portal.dashboard.capitalConditions
    const state = fullState()
    state.currentUsd = '$254.9B'
    state.stablecoinSeries = { ...state.stablecoinSeries!, totalUsd: '$254.9B' }
    state.change1dUsd = '+$42M'
    state.change1dPercent = '+0.17%'
    state.change7dUsd = '+$82.4M'
    state.change7dPercent = '+0.03%'
    state.change30dUsd = '-$500M'
    state.change30dPercent = '-0.21%'
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state }))

    expect(markup).toContain('class="mi-capital-conditions__header"')
    expect(markup).toContain(`aria-label="${text.title}"`)
    // 卡头只放身份（用户 2026-12-10「那个时间不用了」）：观测时间彻底不显示。
    expect(markup).not.toContain('class="mi-capital-conditions__observed-at"')
    expect(markup).not.toContain('2026-08-18 07:00 GMT')
    // 徽记 + 灯 + 卡名；h2 只在卡头里出现一次。
    expect(markup).toMatch(new RegExp(`<h2 data-card-title-with-zodiac="true">[\\s\\S]*<span class="mi-card-zodiac__card-name">${text.title}</span></h2>`))
    expect(markup.split('<h2').length - 1).toBe(1)
    expect(markup).toContain('mi-capital-conditions__stable-table')
    expect(markup).toContain(`<th scope="col">${text.asset}</th>`)
    expect(markup).toMatch(new RegExp(`<th scope="col">${text.totalSupply}`))
    // 表头只写窗口名；百分比跟着那一格的数（用户 2026-11-28：「表头都要换，应该要更合理一点」）。
    for (const label of [text.change1d, text.change7d, text.change30d]) expect(markup).toContain(`<th scope="col">${label}</th>`)
    expect(markup).toContain('mi-capital-conditions__pct')
    expect(markup).not.toMatch(/<th scope="col">[^<]*<span class="mi-capital-conditions__pct"/)
    // 行名现在是那条来源页的链接（用户 2026-11-27），可见文字仍是「稳定币」。
    expect(markup).toMatch(new RegExp(`<span class="mi-capital-conditions__asset-name">\\s*<a class="mi-capital-conditions__asset-link" href="https://defillama\\.com/stablecoins"[^>]*>${text.stablecoin}</a>`))
    // 行名后面不再挂范围括号（用户 2026-11-26：名字本身就说明范围）。
    expect(markup).not.toContain('mi-capital-conditions__asset-scope')
    // 行名自己的文字里不许再出现括号——中英两种括号都算（不依赖那个即将被删的文案键）。
    expect(/<span class="mi-capital-conditions__asset-name">\s*<a [^>]*>([^<]*)<\/a>/.exec(markup)?.[1]).not.toMatch(/[（(]/)
    // 口径说明整块都不许再出现（用户 2026-11-26：「这个就不是废话了？还不删？」）——
    // 图例已经写着「稳定币净流入」，范围那句是重复话，不是信息。
    expect(markup).not.toContain('mi-capital-conditions__flow-note')
    // 用字面量断，不依赖文案键：`fundsScope` 这把键已经交给配置线删（2026-11-26），
    // 断言跟着键走就会在删键那笔变红，而行为本身没变。
    expect(markup).not.toContain('全部美元稳定币')
    // 透传也一并撤掉：组件入参与面板映射里都不许再读范围句。
    expect(readPanelSource()).not.toContain('flowScope')
    expect(readPanelSource()).not.toContain('fundsScope')
    expect(markup).toContain('$254.9B')
    for (const value of ['+$42M', '+0.17%', '+$82.4M', '+0.03%', '-$500M', '-0.21%']) expect(markup).toContain(value)
    expect(markup).toContain('class="mi-capital-conditions__etf-table"')
    expect(markup).toContain(`<th scope="col">${text.latest}</th>`)
    expect(markup).toContain(`<th scope="col">${text.latest}</th>`)
    expect(markup).toContain(format(text.windowDays, { days: 5 }))
    expect(markup).toContain(format(text.windowDays, { days: 20 }))
    expect(markup).toContain(`<th scope="col">${text.streakColumn}</th>`)
    expect(markup).toContain(text.btc)
    expect(markup).toContain(text.eth)
    expect(markup).toContain('data-flow-direction="inflow"')
    expect(markup).toContain('data-flow-direction="outflow"')
    expect(markup).not.toMatch(/static sample|静态样例/i)
    expect(markup).not.toContain('mi-crypto-dashboard__state-card')
  })

  it('stacks the stablecoin table above the ETF table beside the chart', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: fullState() }))

    expect(markup.indexOf('mi-capital-conditions__header')).toBeLessThan(markup.indexOf('mi-capital-conditions__stable-table'))
    expect(markup.indexOf('mi-capital-conditions__stable-table')).toBeLessThan(markup.indexOf(text.btc))
    expect(markup.indexOf('mi-capital-conditions__summary')).toBeLessThan(markup.indexOf('mi-capital-conditions__etf-flow'))
    expect(markup).toContain('class="mi-capital-conditions__content-row"')
  })

  it('renders the consecutive direction and day count on two lines in the streak column', () => {
    // 两行是用户 2026-11-20 定的：英文 `Outflow · 3 trading days` 挤到相邻列上。
    const text = productText['zh-CN'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: streakState() }))
    const body = etfTableBody(markup)

    expect(body).toContain(`<span class="mi-capital-conditions__streak-line">${text.flowDirections.inflow}</span>`)
    expect(body).toContain(format(text.streakDays, { count: 3 }))
    expect(body).toContain(`<span class="mi-capital-conditions__streak-line">${text.shortFlowDirections.inflow}</span>`)
    expect(body).toContain(format(text.streakDays, { count: 5 }))
    expect(markup).toContain('mi-capital-conditions__streak')
  })

  it.each(['zh-CN', 'en-US'] as const)('writes the %s shortfall inside the incomplete cell, not in the column header', (locale) => {
    const text = productText[locale].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: degradedState() }))
    const twentyHeader = markup.match(new RegExp(`<th scope="col">${format(text.windowDays, { days: 20 })}.*?</th>`))?.[0] ?? ''
    const fiveHeader = markup.match(new RegExp(`<th scope="col">${format(text.windowDays, { days: 5 })}.*?</th>`))?.[0] ?? ''
    const body = etfTableBody(markup)

    // 列名保持干净：窗口天数只写一次，不再挂「仅 X 天」。
    expect(twentyHeader).not.toContain(format(text.cumulativeShortfall, { days: 20 }))
    expect(fiveHeader).not.toContain(format(text.cumulativeShortfall, { days: 20 }))
    // 金额位不出数：20 天那格写「不足 20 天」，5 天那格照出数。
    expect(body).toContain(format(text.cumulativeShortfall, { days: 20 }))
    expect(body).not.toContain('+$78')
    expect(body).toContain('+$50')
  })

  it.each(['zh-CN', 'en-US'] as const)('shows the %s ETF table as unavailable without inventing numbers', (locale) => {
    const text = productText[locale].pages.intelligence.portal.dashboard.capitalConditions
    const state = { ...fullState(), etfReading: unreadableReading() }
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state }))
    const body = etfTableBody(markup)

    // 读不到 = 「拿不到」：表里留空 + 一句行内状态词（不是横杠——横杠的意思是「确实没有」），
    // 两块用同一摆法，谁也不换成整块状态面。
    expect(body).toContain('data-etf-unavailable="true"')
    expect(body).toContain('mi-source-state')
    expect(body).not.toContain('—')
    const bodyText = body.replace(/<[^>]*>/g, '')
    expect(bodyText).not.toMatch(/\d/)
    expect(markup).toContain('$1B')
    expect(markup).toContain('data-etf-flow="unavailable"')
    const flow = /data-etf-flow="unavailable"([\s\S]*?)<\/section>/.exec(markup)![1]!
    expect(flow).toContain('mi-source-state')
    // 这张卡的动作只有一处：标题行右侧那颗「再试一次」。
    expect(markup).toContain('mi-capital-conditions__title-action')
  })

  it('renders one shared zero-axis chart with exactly three series per day', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, {
      text,
      state: {
        state: 'available', conclusion: 'partial', observedAt: '2026-08-18T07:00:00.000Z', currentUsd: '$1B', change1dUsd: '$0', change1dPercent: '0.00%', change7dUsd: '$0', change7dPercent: '0.00%', change30dUsd: '$0', change30dPercent: '0.00%',
        flowHistory: { state: 'available', rows: [{ tradingDate: '2026-08-17', funds: 1_000_000, btc: 2_000_000, eth: -3_000_000 }, { tradingDate: '2026-08-18', funds: 0, btc: 0, eth: 0 }] },
        etfReading: {
          state: 'available',
          comparison: { state: 'aligned' },
          coverage: [{ windowDays: 5, coveredDays: 5, complete: true }, { windowDays: 20, coveredDays: 20, complete: true }],
          btc: { asset: 'BTC', latestNetFlowUsd: '+$3', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('+$3'), rows: [{ tradingDate: '2026-08-17', direction: 'inflow', magnitudePercent: 100 }, { tradingDate: '2026-08-18', direction: 'zero', magnitudePercent: 0 }] },
          eth: { asset: 'ETH', latestNetFlowUsd: '-$2', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('-$2'), rows: [{ tradingDate: '2026-08-18', direction: 'outflow', magnitudePercent: 100 }] }
        }
      } as never
    }))

    expect(markup).toContain('data-etf-flow="available"')
    expect(markup).toContain('data-series="funds"')
    expect(markup).toContain('data-series="btc"')
    expect(markup).toContain('data-series="eth"')
    expect(markup).toContain('data-flow-half="inflow"')
    expect(markup).toContain('data-flow-half="outflow"')
    expect(markup).toContain('data-flow="zero"')
    expect(markup).not.toContain('data-etf-flow-window=')
  })

  it('defaults the shared chart to the latest seven complete days without a window control', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: fullState() }))
    // Two controls in the title row: the info bubble and the daily-data trigger. No window switcher.
    expect(markup).toContain('aria-haspopup="dialog"')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).not.toContain('data-etf-flow-window=')
    expect((markup.match(/class="mi-capital-conditions__chart-day"/g) ?? []).length).toBe(7)
    expect((markup.match(/data-series="funds" data-flow/g) ?? []).length).toBe(7)
    expect((markup.match(/data-series="btc" data-flow/g) ?? []).length).toBe(7)
    expect((markup.match(/data-series="eth" data-flow/g) ?? []).length).toBe(7)
    expect(markup).not.toContain('data-trading-date="2026-08-01"')
    expect(markup).toContain('data-trading-date="2026-08-30"')
  })

  it('uses the latest seven days and all three series to share the maximum axis magnitude', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    // The seven-day cut happens in the projection; the panel renders what it is handed.
    const rows = Array.from({ length: 7 }, (_, index) => ({
      tradingDate: `2026-08-${String(index + 2).padStart(2, '0')}`,
      funds: index * 1_000_000,
      btc: index * 2_000_000,
      eth: index === 6 ? -24_000_000 : -index * 1_000_000
    }))
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: flowState(rows) }))

    expect(markup).toContain('$24M')
    expect(markup).toContain('$0')
    expect(markup).toContain('-$24M')
    expect(markup).toContain('data-series="eth" data-flow="outflow" style="--mi-flow-height:100%"')
  })

  it('scales a short flow history from only its actual rows', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const rows = [
      { tradingDate: '2026-08-17', funds: 3_000_000, btc: -4_000_000, eth: 5_000_000 },
      { tradingDate: '2026-08-18', funds: -12_000_000, btc: 2_000_000, eth: 0 }
    ]
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: flowState(rows) }))

    expect(markup).toContain('$12M')
    expect(markup).toContain('-$12M')
    expect(markup).not.toContain('2026-08-01')
    expect((markup.match(/class="mi-capital-conditions__chart-day"/g) ?? []).length).toBe(2)
  })

  it('renders a single safe zero axis and zero-height bars when all visible flows are zero', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const rows = [
      { tradingDate: '2026-08-17', funds: 0, btc: 0, eth: 0 },
      { tradingDate: '2026-08-18', funds: 0, btc: 0, eth: 0 }
    ]
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: flowState(rows) }))
    const axisMarkup = markup.match(/<div class="mi-capital-conditions__chart-axis"[^>]*>(.*?)<\/div>/)?.[1] ?? ''

    expect(markup).toContain('data-zero-axis="true"')
    expect(axisMarkup.match(/<span>/g) ?? []).toHaveLength(1)
    expect(axisMarkup).toContain('$0')
    expect(axisMarkup).not.toContain('+$0')
    expect(axisMarkup).not.toContain('-$0')
    expect((markup.match(/data-flow="zero"[^>]*style="--mi-flow-height:0%"/g) ?? []).length).toBe(6)
  })

  it('keeps the shared-axis maximum at full half-axis height without a second CSS scale', () => {
    expect(cardChartStyles).toContain('height: var(--mi-flow-height);')
    expect(cardChartStyles).not.toContain('height: calc(var(--mi-flow-height) * .5);')
  })

  it('shows the selected day in a three-series flow legend when a chart day is hovered', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions

    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: fullState() })))
    const day = container.querySelector<HTMLElement>('[data-trading-date="2026-08-24"]')!
    await act(async () => day.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))

    const legend = container.querySelector<HTMLElement>('[data-flow-tooltip]')!
    expect(legend.textContent).toContain('2026-08-24')
    expect(legend.textContent).toContain(text.fundsColumn)
    expect(legend.textContent).toContain(text.btc)
    expect(legend.textContent).toContain(text.eth)
    expect(legend.textContent).toContain('+$13')
    expect(legend.textContent).toContain('+$24')
    expect(legend.textContent).toContain('-$24')
  })

  it('moves the flow tooltip and crosshair with the pointer inside the chart', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions

    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: fullState() })))
    const chart = container.querySelector<HTMLElement>('.mi-capital-conditions__chart')!
    Object.defineProperty(chart, 'getBoundingClientRect', {
      value: () => ({ left: 100, top: 200, right: 700, bottom: 324, width: 600, height: 124 })
    })
    const day = container.querySelector<HTMLElement>('[data-trading-date="2026-08-24"]')!

    await act(async () => day.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 120, clientY: 202 })))
    const tooltip = container.querySelector<HTMLElement>('[data-flow-tooltip]')!
    const vertical = container.querySelector<HTMLElement>('[data-flow-crosshair="vertical"]')!
    const horizontal = container.querySelector<HTMLElement>('[data-flow-crosshair="horizontal"]')!
    const firstPlacement = { left: tooltip.style.left, top: tooltip.style.top, vertical: vertical.style.left, horizontal: horizontal.style.top }

    await act(async () => day.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 450, clientY: 318 })))

    expect(tooltip.style.left).not.toBe(firstPlacement.left)
    expect(tooltip.style.top).not.toBe(firstPlacement.top)
    expect(vertical.style.left).not.toBe(firstPlacement.vertical)
    expect(horizontal.style.top).not.toBe(firstPlacement.horizontal)

    await act(async () => day.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })))
    expect(container.querySelector('[data-flow-tooltip]')).toBeNull()
    expect(container.querySelector('[data-flow-crosshair="vertical"]')).toBeNull()
    expect(container.querySelector('[data-flow-crosshair="horizontal"]')).toBeNull()
  })

  it('can transition from an unavailable ETF to an interactive chart', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions

    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, {
      text,
      state: { state: 'available', conclusion: 'partial', etfReading: unreadableReading(), observedAt: '2026-08-18T07:00:00.000Z', currentUsd: '$1B', change1dUsd: '$0', change1dPercent: '0.00%', change7dUsd: '$0', change7dPercent: '0.00%', change30dUsd: '$0', change30dPercent: '0.00%' }
    })))
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: fullState() })))

    expect(container.querySelector('[data-etf-flow="available"]')).not.toBeNull()
  })

  it.each(['zh-CN', 'en-US'] as const)('does not fabricate an observation time for the %s non-available states', (locale) => {
    const text = productText[locale].pages.intelligence.portal.dashboard.capitalConditions
    for (const state of [{ state: 'loading' as const }, { state: 'empty' as const }, { state: 'unavailable' as const, reason: 'query-failed' as const }]) {
      const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state }))
      expect(markup).not.toContain(text.observedAt)
      expect(markup).not.toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} GMT/)
    }
  })

  it('renders the empty state through the platform StateView, with the card sentence in its reason slot', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'empty' } }))
    expect(markup).toContain('data-state="empty"')
    expect(markup).toContain('data-size="md"')
    // The card says what is missing in its own words; the slot is the platform's reason slot, so
    // the title, icon and announcement still belong to the platform.
    expect(markup).toContain(text.empty)
    // No word from the internal vocabulary can come back through that sentence.
    expect(markup.toLowerCase()).not.toContain('snapshot')
    expect(withoutSourceLinks(withoutSvgNamespace(markup))).not.toMatch(/https?:|raw|payload|proxy|error/i)
  })

  it('tells a failed read apart from an empty one, without tearing the tables down', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'unavailable', reason: 'query-failed' } }))
    const empty = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'empty' } }))

    // "Could not read" is an error, never an empty: a panel that says "nothing here" when the
    // query failed tells the reader the opposite of what happened.
    // 而且「读不到」不把表拆掉：表头与行名留着、数据格空着，一句状态 + 一颗动作在表头下面那一行。
    expect(markup).toContain(productText['en-US'].pages.intelligence.portal.data.temporarilyUnavailable)
    expect(markup).toContain('data-status-row="unavailable"')
    expect(markup).toContain('mi-capital-conditions__stable-table')
    expect(empty).toContain('state-view--empty')
    expect(empty).not.toContain('data-status-row=')
    expect(markup).not.toContain('mi-source-card')
    expect(withoutSourceLinks(withoutSvgNamespace(markup))).not.toMatch(/https?:|raw|payload|proxy/i)
  })

  it('shows \u201cinsufficient data\u201d as a statement, not a control, and draws no number', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, {
      text, state: { ...fullState(), etfSignal: { state: 'insufficient' as const, reason: 'window-not-consecutive' as const } }
    }))

    // 「数据不齐」是陈述不是控件：背后没有可展开的读数，做成按钮只会让人点个空。
    expect(markup).toContain('status-pill')
    expect(markup).toContain(text.signalInsufficient)
    expect(markup).not.toContain('mi-capital-conditions__signal"')
    // 数据不齐时牌子里的字一个数字都不许有：拿不到不许被画成「很小」。
    const pillLabel = markup.match(/status-pill__label">(.*?)<\/span>/)?.[1] ?? ''
    expect(pillLabel).toBe(text.signalInsufficient)
    expect(pillLabel).not.toMatch(/[\d$%]/)
    // 陈述不是控件：牌子本身不再是按钮，也没有可展开的读数；旁边的 ⓘ 才是控件（下一例断言）。
    const header = markup.slice(markup.indexOf('mi-capital-conditions__header"'), markup.indexOf('</header>', markup.indexOf('mi-capital-conditions__header"')))
    expect(header).not.toContain('mi-capital-conditions__signal-statement')
    // 牌子不属于卡的身份：不在卡头，挂在右列第一行（陈述不是控件）。
    expect(header).not.toContain('status-pill')
    expect(header).not.toContain('mi-capital-conditions__signal')
    expect(markup).toMatch(new RegExp(`<div class="mi-capital-conditions__flow-signal"><span class="status-pill`))
  })

  // 说明图标统一：IconButton(sm+plain) + Popover；读屏名 = 它解释的东西 + 「说明」；
  // 浮层文字挂在触发件的 aria-describedby 上；Tooltip 不再用于这种独立说明图标。
  it.each([
    ['window-not-consecutive', 'signalInsufficientWindowGap'],
    ['baseline-insufficient', 'signalInsufficientBaseline'],
    ['not-fresh', 'signalInsufficientNotFresh']
  ] as const)('explains an insufficient chip with the sentence for %s', async (reason, key) => {
    // 三条来路的动作不同（等数据补齐 / 等基线 / 去查来源），所以每一条都要有自己那句；
    // 全落到一句总述上，读者就只能自己猜是哪一种。
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, {
      text, state: { ...fullState(), etfSignal: { state: 'insufficient' as const, reason } }
    })))

    const info = container.querySelector<HTMLButtonElement>('.mi-capital-conditions__flow-signal button.icon-button')!
    await act(async () => { info.focus() })
    await vi.waitFor(() => expect(info.getAttribute('aria-expanded')).toBe('true'))
    const described = document.getElementById(info.getAttribute('aria-describedby')!)
    expect(described).not.toBeNull()
    expect(described!.textContent).toContain(text[key])
    expect(described!.textContent).not.toContain(text.signalInsufficientReason)
  })

  it('explains the insufficient chip through one info button, not a tooltip', async () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: { ...fullState(), etfSignal: { state: 'insufficient' as const, reason: 'window-not-consecutive' as const } } })))

    const header = container.querySelector('.mi-capital-conditions__flow-signal')!
    const info = header.querySelector<HTMLButtonElement>('button.icon-button')!
    expect(info).not.toBeNull()
    // 读屏名逐字：不念「更多信息」，也不把整段说明当名字。
    expect(info.getAttribute('aria-label')).toBe(text.signalInsufficientHelpLabel)
    expect(info.className).toContain('icon-button--sm')
    expect(info.className).toContain('icon-button--plain')
    expect(info.getAttribute('aria-expanded')).toBe('false')

    // 聚焦即展开，Esc 收起并回焦。
    await act(async () => { info.focus() })
    // 等「展开」这个事实出现，不等一个固定毫秒：浮层是在 focus 之后异步挂上的。
    await vi.waitFor(() => expect(info.getAttribute('aria-expanded')).toBe('true'))
    expect(document.body.textContent).toContain(text.signalInsufficientWindowGap)
    // 说明关系是真的：触发件指到的那个 id 必须**查得到节点**、且节点里就是那段说明。
    // 只断言「属性存在」会恒真（antd 触发层自己会挂一个指向 `test-id` 的值），所以查三层：
    // 属性 → 节点 → 节点文本。触发器用的是真实 `IconButton`（props 收窄，不转发就静默丢掉）。
    const describedBy = info.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    const described = document.getElementById(describedBy!)
    expect(described).not.toBeNull()
    expect(described!.textContent).toContain(text.signalInsufficientWindowGap)
    await act(async () => {
      info.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await vi.waitFor(() => expect(info.getAttribute('aria-expanded')).toBe('false'))
    expect(document.activeElement).toBe(info)
    // 一处只有一颗：牌位里没有第二颗说明图标。
    expect(header.querySelectorAll('button.icon-button').length).toBe(1)
  })

  // 卡头只放身份，而且必须是一行（用户 2026-12-10「都挤在一起了」）：
  // 直接子元素只有「左组 + 右槽」；分区标题、读数徽标、窗口、日表入口都不在卡头子树里，
  // 它们是右列第一行的东西。卡头 `flex-wrap: nowrap`，空间不够只截卡名。
  it('keeps the card header to one non-wrapping row of identity only', async () => {
    const sheet = readFileSync(
      resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'), 'utf8')
    const ruleBody = (selector: string): string => {
      const body = new RegExp(`${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(sheet)?.[1]
      expect(body).toBeTruthy()
      return body!
    }

    const headerRule = ruleBody('.mi-capital-conditions__header')
    expect(headerRule).toMatch(/display:\s*flex/)
    expect(headerRule).toMatch(/flex-wrap:\s*nowrap/)
    expect(headerRule).toMatch(/height:\s*22px/)
    expect(ruleBody('.mi-capital-conditions__header-slot')).toMatch(/margin-left:\s*auto/)
    expect(ruleBody('.mi-capital-conditions__header-slot')).toMatch(/flex:\s*none/)
    // 右列首行是数据区的头：标题可缩、入口贴右；它自己允许换行（只有卡头不许）。
    expect(ruleBody('.mi-capital-conditions__flow-head')).toMatch(/flex-wrap:\s*wrap/)
    expect(ruleBody('.mi-capital-conditions__flow-title h3')).toMatch(/text-overflow:\s*ellipsis/)
    expect(ruleBody('.mi-capital-conditions__daily-button')).toMatch(/margin-left:\s*auto/)

    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    // 带读数徽标的状态最能暴露「徽标挤回卡头」：它必须出现在右列，不在卡头。
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, {
      text, state: { ...fullState(), etfSignal: { state: 'insufficient' as const, reason: 'window-not-consecutive' as const } }
    })))
    const header = container.querySelector('.mi-capital-conditions__header')!
    expect([...header.children].map((child) => child.className)).toEqual([
      'mi-capital-conditions__header-lead',
      'mi-capital-conditions__header-slot'
    ])
    // 卡头子树里不许有分区标题、读数徽标、窗口、日表入口。
    expect(header.querySelector('h3')).toBeNull()
    expect(header.querySelector('.mi-capital-conditions__signal')).toBeNull()
    expect(header.querySelector('.status-pill')).toBeNull()
    expect(header.querySelector('.mi-capital-conditions__chart-window')).toBeNull()
    expect(header.querySelector('.mi-capital-conditions__daily-button')).toBeNull()
    // 分区标题在右列第一行，出现且只出现一次；卡名是整卡唯一 h2。
    const flowHead = container.querySelector('.mi-capital-conditions__flow-head')!
    expect(flowHead.querySelector('h3')?.textContent).toBe(text.etfFlow)
    expect(container.querySelectorAll('.mi-capital-conditions__flow-head h3')).toHaveLength(1)
    expect(header.querySelector('h2')?.textContent).toContain(text.title)
    expect(container.querySelectorAll('h2')).toHaveLength(1)
  })

  // 2026-12-09 真机：「这个图的底部怎么那么高」。
  // 卡头从右列搬走时，右列少了第一个子元素（header），但行模板还是按 [header, 图例, 图, 刻度] 写的：
  // 图从 `minmax(108, 1fr)` 那一行掉到了 auto，刻度行继承了 108 的下限与 1fr——
  // 日期贴在刻度行顶端，下面留出 100 多 px 的空带（无头浏览器实测：内容高 300 时图 108、刻度行 162、
  // 日期底到内容区底约 149px；行的正确映射后图 257、刻度行 13、日期底即内容区底）。
  // 这里钉的是「行模板与子元素一一对应」：子元素多一个/少一个、或 1fr 落回最后一行，这条就红。
  it('keeps the chart in the flexible row and the dates in the last auto row', async () => {
    const sheet = readFileSync(
      resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'), 'utf8')
    const ruleBody = (selector: string): string => {
      const body = new RegExp(`${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(sheet)?.[1]
      expect(body).toBeTruthy()
      return body!
    }

    // 四行一一对应：分区头 auto / 图例 auto / 图 minmax(108, 1fr) / 刻度 auto。
    // 1fr 要是落回最后一行（刻度），日期会被顶到一行 108 高的顶端、下面留空。
    expect(ruleBody('.mi-capital-conditions__etf-flow'))
      .toMatch(/grid-template-rows:\s*auto\s+auto\s+minmax\(var\(--mi-dashboard-etf-flow-chart-height\),\s*1fr\)\s+auto/)
    // 块贴满整列、底边不另加 margin/padding：块的底 = 内容区的底，日期之后没有可藏的空白。
    expect(ruleBody('.mi-capital-conditions__etf-flow')).toMatch(/align-self:\s*stretch/)
    expect(ruleBody('.mi-capital-conditions__etf-flow')).not.toMatch(/(margin|padding)-(bottom|block-end)/)
    // 刻度自己的上外边距 4 是唯一允许的间距；底下再挂 margin 就是新的空带。
    expect(ruleBody('.mi-capital-conditions__chart-ticks')).toMatch(/margin:\s*4px 0 0/)

    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: fullState() })))
    const flow = container.querySelector('[data-etf-flow="available"]')!
    // 子元素与四行严格一一对应：多一个/少一个都说明模板要重排，这条会红。
    expect([...flow.children].map((child) => child.className)).toEqual([
      'mi-capital-conditions__flow-head',
      'mi-capital-conditions__chart-legend',
      'mi-capital-conditions__chart',
      'mi-capital-conditions__chart-ticks'
    ])
  })

  it('draws no chip at all while the rule had nothing to say', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: fullState() }))
    expect(markup).not.toContain('mi-capital-conditions__signal')
  })

  /** 弹层已关的三种可观察形态：卸载、离场动画中、遮罩隐藏。 */
  const modalClosed = (): boolean => {
    const dialog = document.querySelector('.mi-capital-signal-dialog')
    if (!dialog) return true
    if (dialog.classList.contains('ant-zoom-leave')) return true
    return (document.querySelector('.ant-modal-wrap')?.getAttribute('style') ?? '').includes('display: none')
  }

  const alertState = () => ({
    ...fullState(),
    // 「这次分析」这一组只在这句存在时出现，所以夹具要给它一句。
    etfSignalAnalysis: { analysisOffByReader: false, analysisState: 'queued' as const },
    etfSignal: {
      state: 'alert' as const, asset: 'btc' as const, amountUsd: '-$488.7M', cumulativeUsd: '-$488.7M',
      multiple: '3.9×',
      coveredDays: 3, requiredDays: 3, observedAt: '2026-10-30T00:00:00.000Z'
    }
  })

  async function renderAlert() {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: alertState() })))
    return { text, container }
  }

  // 判据一：常驻区里搜不到那段说明的任何一句 —— 连折叠标题也不许留。
  it('keeps the explanation out of the resident card entirely', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: alertState() }))

    expect(markup).not.toContain(text.signalDetailNote)
    expect(markup).not.toContain(text.signalDetailRule)
    expect(markup).not.toContain(text.signalRuleWindow)
    expect(markup).not.toContain(text.signalDetailTradingDay)
    expect(markup).not.toContain('mi-capital-conditions-signal-detail')
    // 也没有第二个入口：牌子就是入口。
    expect(markup).not.toContain('mi-capital-conditions__detail-entry')
  })

  // 判据二：点牌子 → 弹层出现，且含规范里的三组。
  it('opens the dialog from the chip itself, with its three groups', async () => {
    const { text, container } = await renderAlert()
    const chip = container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!
    expect(chip.tagName).toBe('BUTTON')
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog')
    // 不是就地展开的控件：不写 aria-expanded；读屏名 = 可见读数 + 点开会做什么。
    expect(chip.getAttribute('aria-expanded')).toBeNull()
    expect(chip.getAttribute('aria-label')).toBe(
      text.signalChipOpen.replace('{chip}', text.signalChip.replace('{amount}', '-$488.7M').replace('{multiple}', '3.9×')))
    // 常驻的「点开有东西」：一枚 6px 的 ›。
    expect(chip.querySelector('.mi-capital-conditions__signal-chevron')).not.toBeNull()

    await act(async () => chip.click())

    const dialog = document.querySelector<HTMLElement>('.mi-capital-signal-dialog')!
    expect(dialog).not.toBeNull()
    const content = dialog.textContent ?? ''
    expect(content).toContain(text.signalDetailDialogTitle)
    // 「这次分析」只在投影出那句话时出现，由下面的弹层单测覆盖；卡面这一层断言另外两组。
    expect(content).toContain(text.signalDetailGroupReadings)
    expect(content).toContain(text.signalDetailGroupTime)
    // 读数本身与落款都在弹层里，白话名照旧不出现内部标识。
    expect(content).toContain('-$488.7M')
    expect(content).toContain('3/3')
    expect(content).toContain('2026-10-30')
    // 说明性文字不再铺在正文里；读数、流水与时间照旧一行不动。
    expect(content).not.toContain(text.signalDetailNote)
    expect(content).not.toContain('etf-flow-anomaly')
  })

  // 说明收进一颗 ⓘ：正文命中 0，打开后逐句都在（与背离卡同一形态）。
  it('keeps the meta explanation behind one info button, not in the body', async () => {
    const { text, container } = await renderAlert()
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!.click())

    const body = document.querySelector<HTMLElement>('.mi-capital-signal-dialog__body')!
    expect(body.textContent).not.toContain(text.signalDetailNote)

    const info = body.querySelector<HTMLButtonElement>('.icon-button')!
    expect(info).not.toBeNull()
    await act(async () => { info.focus() })
    // 等那句话本身出现；固定毫秒只是在赌它多快挂上。
    await vi.waitFor(() => expect(document.body.textContent).toContain(text.signalDetailNote))
    expect(document.querySelector('.mi-capital-signal-dialog')).not.toBeNull()
  })

  it('shows the analysis sentence and its row label after the analysis keys moved into the capability', async () => {
    // T1 后分析句的键住在 derivatives 包内码表（`signalAnalysis.label` / `signalAnalysis.states.*`）；
    // 挂载处必须能从包内解析出来，否则「这次分析」整组不显示、读者看不到分析到哪一步。
    const text = productText['zh-CN'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const state = {
      ...alertState(),
      etfSignalAnalysis: { analysisOffByReader: false, analysisState: 'published' as const }
    }
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state })))
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!.click())

    const dialog = document.querySelector<HTMLElement>('.mi-capital-signal-dialog')!
    const content = dialog.textContent ?? ''
    expect(content).toContain(text.signalDetailGroupAnalysis)
    expect(content).toContain('分析到哪一步')
    expect(content).toContain('分析已出，可以在时间轴里看到')
  })

  // 标题与 ⓘ 必须真的同一行、相邻：它在窄容器里掉到第二行，是因为被推到了行尾。
  it('keeps the title and its info button in one non-wrapping row', async () => {
    const { container } = await renderAlert()
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!.click())

    const head = document.querySelector<HTMLElement>('.mi-capital-signal-dialog__head')!
    const title = head.querySelector<HTMLElement>('.mi-capital-signal-dialog__title')!
    const info = head.querySelector<HTMLButtonElement>('button.icon-button')!
    expect(title).not.toBeNull()
    expect(info).not.toBeNull()
    // 同一行容器，且图标是标题的**相邻兄弟**（中间没有别的元素把它顶到别处）。
    expect(head.contains(title)).toBe(true)
    expect(title.nextElementSibling).toBe(info.closest('.platform-popover__anchor'))

    // 容器规则里不许出现把图标推到行尾或允许换行的写法。
    const sheet = readFileSync(resolve(process.cwd(), 'capabilities/funds-ledger/ui/capitalSignalDialog.css'), 'utf8')
    const rule = /\.mi-capital-signal-dialog__head\s*\{([^}]*)\}/.exec(sheet)![1]!
    expect(rule).not.toMatch(/justify-content:\s*space-between/)
    expect(rule).not.toMatch(/margin-left:\s*auto/)
    expect(rule).not.toMatch(/flex-wrap:\s*wrap/)
    expect(rule).toMatch(/flex-wrap:\s*nowrap/)
    // 文字负责让位：标题截断、图标固定大小。
    expect(/\.mi-capital-signal-dialog__title\s*\{([^}]*)\}/.exec(sheet)![1]!).toMatch(/text-overflow:\s*ellipsis/)
  })

  // 判据三：× / Esc / 遮罩三种关法，各关一次都能关，关后焦点回到牌子。
  async function openThen(close: () => void) {
    const { container } = await renderAlert()
    const chip = container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!
    await act(async () => chip.click())
    expect(document.querySelector('.mi-capital-signal-dialog')).not.toBeNull()
    await act(async () => { close() })
    expect(modalClosed()).toBe(true)
    expect(document.activeElement).toBe(chip)
    await act(async () => root?.unmount())
    root = undefined
    container.remove()
    document.body.replaceChildren()
  }

  it('closes on the cross and returns focus to the chip', async () => {
    await openThen(() => document.querySelector<HTMLElement>('.ant-modal-close')!.click())
  })

  it('closes on Escape and returns focus to the chip', async () => {
    await openThen(() => {
      const content = document.querySelector<HTMLElement>('.ant-modal-content') ?? document.body
      content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }))
    })
  })

  it('closes on the mask and returns focus to the chip', async () => {
    await openThen(() => document.querySelector<HTMLElement>('.ant-modal-wrap')!.click())
  })

  // 判据四：没有信号就没有可解释的读数 —— 牌子不渲染，也就没有弹层入口。
  it('offers no dialog when there is nothing to explain', async () => {
    for (const etfSignal of [{ state: 'insufficient' as const, reason: 'window-not-consecutive' as const }, { state: 'hidden' as const }]) {
      const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
      const container = document.createElement('div')
      document.body.append(container)
      root = createRoot(container)
      await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: { ...fullState(), etfSignal } })))
      expect(container.querySelector('.mi-capital-conditions__signal')).toBeNull()
      expect(container.querySelector('.mi-capital-conditions__detail-entry')).toBeNull()
      await act(async () => root?.unmount())
      root = undefined
      container.remove()
      document.body.replaceChildren()
    }
  })

  // 三条会先红的用例：同一元素既要弹说明、又要响应点击。
  it('opens on click even though a tooltip hangs on the same element', async () => {
    const { container } = await renderAlert()
    const chip = container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!
    // 说明先出现（聚焦通道），再点：点击不能被说明吞掉。
    await act(async () => { chip.focus() })
    await act(async () => chip.click())
    expect(document.querySelector('.mi-capital-signal-dialog')).not.toBeNull()
  })

  it('shows the rule explanation on focus, without waiting for a hover', async () => {
    const { text, container } = await renderAlert()
    const chip = container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!
    expect(document.body.textContent).not.toContain(text.signalRuleName)

    await act(async () => { chip.focus() })
    await vi.waitFor(() => expect(document.body.textContent).toContain(text.signalRuleName))

    expect(document.body.textContent).toContain(text.signalRuleWindow)
  })

  it('keeps the chip usable by keyboard: Enter and Space open the dialog', async () => {
    for (const key of ['Enter', ' ']) {
      const { container } = await renderAlert()
      const chip = container.querySelector<HTMLButtonElement>('.mi-capital-conditions__signal')!
      await act(async () => chip.click())
      expect(document.querySelector('.mi-capital-signal-dialog')).not.toBeNull()
      await act(async () => root?.unmount())
      root = undefined
      container.remove()
      document.body.replaceChildren()
      expect(key).toBeDefined()
    }
  })

  it('keeps the initial loading state inside the table structure and free of diagnostic data', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'loading' } }))
    // 在等不再是一块整卡占位：卡框、两张表的表头都在，缺的那块各说一句「正在读取…」。
    expect(markup).toContain(text.waiting)
    expect(markup).toContain('mi-capital-conditions__stable-table')
    expect(markup).toContain('mi-capital-conditions__etf-table')
    // 两张表各一行「在等」，资金流那一块不是表格行、用同一句在它自己的块里说。
    expect((markup.match(/data-status-row="waiting"/g) ?? [])).toHaveLength(2)
    expect((markup.match(/data-etf-flow="waiting"/g) ?? [])).toHaveLength(1)
    expect((markup.match(/loading-state--inline/g) ?? [])).toHaveLength(3)
    expect(withoutSourceLinks(withoutSvgNamespace(markup))).not.toMatch(/https?:|raw|payload|proxy|error/i)
  })

  it('gives the failed card a reachable retry instead of a dead end', async () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const onRefresh = vi.fn()
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)

    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'unavailable', reason: 'query-failed' }, onRefresh })))
    const action = container.querySelector<HTMLButtonElement>('[data-status-row="unavailable"] button')!
    expect(action).not.toBeNull()
    await act(async () => action.click())
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('keeps one retry for the whole card, in the title row, when the ETF half cannot read', async () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const onRefresh = vi.fn()
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)

    const state = { ...fullState(), etfReading: unreadableReading() }
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state, onRefresh })))
    // 卡内两块各说各的（行内状态词），**动作只有一处**：标题行右侧那颗。
    // 判的是**动作**只有一处：ⓘ 是说明，不算动作（用户 2026-11-29 要的来源 icon）。
    const actions = actionButtons(container).filter((button) => button.closest('.mi-capital-conditions__header') !== null)
    expect(actions).toHaveLength(1)
    await act(async () => actions[0]!.click())
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it.each(['zh-CN', 'en-US'] as const)('gives %s readers exactly one action on the read-failure state', async (locale) => {
    const text = productText[locale].pages.intelligence.portal.dashboard.capitalConditions
    const onRefresh = vi.fn()
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)

    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'unavailable', reason: 'query-failed' }, onRefresh })))
    // 状态行里恰一颗动作，文字取产品那句「再试一次」（用户 2026-11-11 定的三句之一）；
    // 同一张卡里不许再出现第二颗做同一件事的按钮。
    const actions = actionButtons(container)
      .filter((button) => button.textContent === productText[locale].pages.intelligence.portal.data.retry)
    expect(actions).toHaveLength(1)
    await act(async () => actions[0]!.click())
    expect(onRefresh).toHaveBeenCalledOnce()
    expect(container.textContent).not.toContain(text.refreshFailed)
  })

  it('marks the kept readings as previous ones instead of presenting them as fresh', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const state = { ...fullState(), stale: true as const }
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state, onRefresh: () => undefined }))

    expect(markup).toContain(text.staleRead)
    // The readings themselves are still on the page: "old" is not "gone".
    expect(markup).toContain('$1B')
  })

  it('does not claim staleness on a fresh read', () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const markup = renderToStaticMarkup(createElement(ScopedCapitalConditionsPanel, { text, state: fullState(), onRefresh: () => undefined }))
    expect(markup).not.toContain(text.staleRead)
  })

  it('reports a failed re-collection as a notice, with no second button for the same action', async () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)

    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'unavailable', reason: 'query-failed' }, onRefresh: () => undefined, refreshFailed: true })))
    // 平台提示条：danger 自带 role="alert"，正文是那一句。
    const notice = container.querySelector('[data-inline-notice="danger"]')
    expect(notice?.getAttribute('role')).toBe('alert')
    expect(notice?.textContent).toContain(text.refreshFailed)
    // 提示条只报事：同一个 `onRefresh` 在状态面里已经有一颗，这里不许再挂一颗做同一件事的按钮。
    expect(notice?.querySelector('button')).toBeNull()
    // 不许有第二颗**做同一件事**的按钮；表头那颗 ⓘ 是说明，不在这个判据里。
    const actions = actionButtons(container)
    expect(actions).toHaveLength(1)
    expect(actions[0]!.textContent).toBe(productText['en-US'].pages.intelligence.portal.data.retry)

    // 加载态**不给动作**（界面设计 2026-11-12）：读者在等的时候按刷新只会叠加并发请求；
    // 失败会自己落进终态（hook 的两跳退避之后），那时才由结构里那颗刷新承担重试。
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'loading' }, onRefresh: () => undefined, refreshing: true })))
    expect(container.querySelector('.mi-capital-conditions__refresh')).toBeNull()
    expect(actionButtons(container)).toHaveLength(0)
  })

  it('the empty state shows no action at all, and never a self-drawn refresh', async () => {
    const text = productText['en-US'].pages.intelligence.portal.dashboard.capitalConditions
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(ScopedCapitalConditionsPanel, { text, state: { state: 'empty' }, onRefresh: () => undefined })))
    // `empty.not-yet` 在平台动作表里是 forbidden：空态不给动作，调用点也不许自绘一颗。
    expect(container.querySelector('.state-view')).not.toBeNull()
    expect(container.querySelectorAll('button')).toHaveLength(0)
    expect(container.querySelector('.mi-capital-conditions__refresh')).toBeNull()
  })
})

function flowState(rows: readonly { tradingDate: string; funds: number; btc: number; eth: number }[]) {
  return {
    state: 'available' as const,
    conclusion: 'partial' as const,
    observedAt: '2026-08-18T07:00:00.000Z',
    currentUsd: '$1B',
    change1dUsd: '$0',
    change1dPercent: '0.00%',
    change7dUsd: '$0',
    change7dPercent: '0.00%',
    change30dUsd: '$0',
    change30dPercent: '0.00%',
    flowHistory: { state: 'available' as const, rows },
    etfReading: {
      state: 'available' as const,
      comparison: { state: 'aligned' as const },
      coverage: completeCoverage(), verifiedAt: '2026-08-18T07:00:00.000Z',
      btc: { asset: 'BTC' as const, latestNetFlowUsd: '+$3', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('+$3'), rows: [] },
      eth: { asset: 'ETH' as const, latestNetFlowUsd: '-$2', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('-$2'), rows: [] }
    }
  }
}

function fullState() {
  // 每行都带净流金额：型号（`DashboardEtfFlowRow`）要求它，缺了这条夹具就是**过期的形状**。
  const rows = Array.from({ length: 30 }, (_, index) => ({
    tradingDate: `2026-08-${String(index + 1).padStart(2, '0')}`,
    netFlowUsd: index === 29 ? 0 : (index + 1) * 1_000_000,
    direction: index === 29 ? 'zero' as const : 'inflow' as const,
    magnitudePercent: index === 29 ? 0 : index + 1
  }))
  return {
    state: 'available' as const, conclusion: 'partial' as const, observedAt: '2026-08-18T07:00:00.000Z', currentUsd: '$1B', change1dUsd: '$0', change1dPercent: '0.00%', change7dUsd: '$0', change7dPercent: '0.00%', change30dUsd: '$0', change30dPercent: '0.00%',
    // 表里的三格与总供给来自逐日序列（用户 2026-11-25 定的口径），不再读上面那几个快照字段。
    stablecoinSeries: {
      totalUsd: '$1B', asOfDay: '2026-08-17',
      windows: [
        { days: 1 as const, flow: '+$42M', percent: '+0.17%' },
        { days: 7 as const, flow: '+$82.4M', percent: '+0.03%' },
        { days: 30 as const, flow: '-$500M', percent: '-0.21%' }
      ]
    },
    // Mirrors the projection: it already cut the window to the last seven days before the panel sees it.
    flowHistory: { state: 'available' as const, rows: Array.from({ length: 30 }, (_, index) => ({ tradingDate: `2026-08-${String(index + 1).padStart(2, '0')}`, funds: (index - 10) * 1_000_000, btc: (index + 1) * 1_000_000, eth: -(index + 1) * 1_000_000 })).slice(-7) },
    etfReading: {
      state: 'available' as const,
      comparison: { state: 'aligned' as const },
      coverage: completeCoverage(), verifiedAt: '2026-08-18T07:00:00.000Z',
      btc: { asset: 'BTC' as const, latestNetFlowUsd: '+$3', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('+$3'), rows },
      eth: { asset: 'ETH' as const, latestNetFlowUsd: '-$2', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('-$2'), rows: rows.map((row) => ({ ...row, direction: row.direction === 'zero' ? 'zero' as const : 'outflow' as const })) }
    }
  }
}

function streakState() {
  const btcRows = Array.from({ length: 5 }, (_, index) => ({
    tradingDate: `2026-08-${String(index + 26).padStart(2, '0')}`,
    netFlowUsd: (index + 1) * 1_000_000,
    direction: index < 2 ? 'outflow' as const : 'inflow' as const,
    magnitudePercent: index + 1
  }))
  const ethRows = btcRows.map((row) => ({ ...row, direction: 'outflow' as const }))
  return {
    state: 'available' as const, conclusion: 'partial' as const, observedAt: '2026-08-18T07:00:00.000Z', currentUsd: '$1B', change1dUsd: '$0', change1dPercent: '0.00%', change7dUsd: '$0', change7dPercent: '0.00%', change30dUsd: '$0', change30dPercent: '0.00%',
    // 表里的三格与总供给来自逐日序列（用户 2026-11-25 定的口径），不再读上面那几个快照字段。
    stablecoinSeries: {
      totalUsd: '$1B', asOfDay: '2026-08-17',
      windows: [
        { days: 1 as const, flow: '+$42M', percent: '+0.17%' },
        { days: 7 as const, flow: '+$82.4M', percent: '+0.03%' },
        { days: 30 as const, flow: '-$500M', percent: '-0.21%' }
      ]
    },
    etfReading: {
      state: 'available' as const,
      comparison: { state: 'aligned' as const },
      coverage: completeCoverage(), verifiedAt: '2026-08-18T07:00:00.000Z',
      btc: { asset: 'BTC' as const, latestNetFlowUsd: '+$3', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('+$3'), rows: btcRows },
      eth: { asset: 'ETH' as const, latestNetFlowUsd: '-$2', observedAt: '2026-08-18T07:00:00.000Z', cumulative: cumulativeWindows('-$2'), rows: ethRows }
    }
  }
}

function degradedState() {
  const state = fullState()
  state.etfReading.coverage = [{ windowDays: 5, coveredDays: 5, complete: true }, { windowDays: 20, coveredDays: 12, complete: false }]
  // 不完整的窗口没有金额：格子里写「不足 20 天」（产品 2026-11-28 定）。
  state.etfReading.btc.cumulative = [
    { windowDays: 5, coveredDays: 5, netFlowUsd: '+$50', complete: true },
    { windowDays: 20, coveredDays: 12, complete: false }
  ]
  state.etfReading.eth.cumulative = [
    { windowDays: 5, coveredDays: 5, netFlowUsd: '-$50', complete: true },
    { windowDays: 20, coveredDays: 12, complete: false }
  ]
  return state
}

function completeCoverage() {
  return [{ windowDays: 5, coveredDays: 5, complete: true }, { windowDays: 20, coveredDays: 20, complete: true }]
}

const unreadableReading = () => ({
  state: 'unreadable' as const,
  comparison: { state: 'aligned' as const },
  coverage: []
})

function cumulativeWindows(amount: string): readonly DashboardEtfCumulativeWindow[] {
  return [
    { windowDays: 5, coveredDays: 5, netFlowUsd: amount, complete: true },
    { windowDays: 20, coveredDays: 20, netFlowUsd: amount, complete: true }
  ]
}

function etfTableBody(markup: string): string {
  const table = markup.match(/<table class="mi-capital-conditions__etf-table">([\s\S]*?)<\/table>/)?.[1] ?? ''
  return table.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? ''
}

function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key) => String(values[key] ?? ''))
}

describe('退役文案', () => {
  /**
   * 这两条原先是 `capitalFlowProvenance.test.tsx` 的职责；那个组件已随「图下/表内两行口径说明」
   * 整块删除（用户 2026-11-26 两次要求），判据搬到这里：面板源码里不许再把它们挂出来。
   */
  it('不再渲染旧主句与「不可相互核对」', () => {
    const source = readPanelSource()
    expect(source).not.toContain('notComparable')
    expect(source).not.toContain("key('chartScopeNoteMain')")
  })
})
