// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { renderWithSourcesUi } from './sourcesUiTestSupport'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'

import { BusinessSettingsContent, BusinessSettingsView, type BusinessKey } from '@capabilities/data-sources/ui'
import { duplicateCardCells, duplicateCellIds, modulesForBusiness } from './dashboardSourceModules'

const t = productText['zh-CN'].settings.intelligenceSources
const resolveText = (key: string): string => resolveProductTextKey('zh-CN', key)

let root: ReturnType<typeof createRoot> | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function renderContent(
  business: BusinessKey,
  overrides: Readonly<{ sourceNames?: Record<string, string>; providerNamesBySource?: Record<string, string> }> = {}
): Promise<{ host: HTMLElement }> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => renderWithSourcesUi(root!, createElement(BusinessSettingsContent, {
    business,
    resolveText,
    sourceNames: overrides.sourceNames ?? t.sourceNames,
    ...(overrides.providerNamesBySource === undefined ? {} : { providerNamesBySource: overrides.providerNamesBySource })
  })))
  return { host }
}

async function render(business: BusinessKey): Promise<{ host: HTMLElement }> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onSelectSource = vi.fn()
  await act(async () => renderWithSourcesUi(root!, createElement(BusinessSettingsView, {
    business,
    onBusinessChange: vi.fn(),
    resolveText,
    sourceNames: t.sourceNames
  })))
  return { host }
}

describe('业务设置的左列', () => {
  it('uses the source-tree row structure: avatar + title + subtitle + chevron', async () => {
    const { host } = await render('dashboard')
    const rows = [...host.querySelectorAll('.business-settings__nav .intelligence-provider-row')]
    // 四个业务分流：看板 / 日历 / 舆情 / 核心指标。
    expect(rows).toHaveLength(4)
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['看板', '日历', '舆情', '核心指标'])
    for (const row of rows) {
      // 与来源树同一套类：头像位、主文字、副标题、右侧 chevron。
      expect(row.querySelector('.intelligence-source-avatar')).not.toBeNull()
      expect(row.querySelector('.intelligence-provider-main small')).not.toBeNull()
      expect(row.querySelector('.intelligence-provider-state svg')).not.toBeNull()
    }
    // 选中态沿用树里的 `selected` + `aria-current`。
    expect(rows[0]?.className).toContain('selected')
    expect(rows[0]?.getAttribute('aria-current')).toBe('true')
  })

/**
   * 2026-11-13 读者截图：设置里「聚合源」那三格直接把源 id 印出来（`macro-calendar-narwhal-e…`），
   * 一串挤在一行互相压住。判据写死：**这一屏渲染出来的任何文本里都不许出现源 id**。
   * 名字两层都取不到时，宁可少渲染这一项，也不许退到 id。
   */
  it('never renders a source id as a name, in any of the three fallbacks', async () => {
    const hasIdFragment = (host: HTMLElement): boolean => (host.textContent ?? '').includes('macro-calendar-')

    // ① 正常：文案表里有名字
    expect(hasIdFragment((await renderContent('calendar')).host)).toBe(false)
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    // ② 源名缺失 → 退到 provider 名，仍不许出现 id
    const fallback = await renderContent('calendar', {
      sourceNames: {},
      providerNamesBySource: {
        'macro-calendar-narwhal-economic-data': 'Narwhal',
        'macro-calendar-narwhal-financial-events': 'Narwhal',
        'macro-calendar-narwhal-central-bank-activities': 'Narwhal'
      }
    })
    expect(hasIdFragment(fallback.host)).toBe(false)
    expect(fallback.host.textContent).toContain('Narwhal')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    // ③ 两层都没有 → 这一项不渲染（行数变少），也不许印 id
    const dropped = await renderContent('calendar', { sourceNames: {}, providerNamesBySource: {} })
    expect(hasIdFragment(dropped.host)).toBe(false)
    expect(dropped.host.querySelectorAll('.business-card__row').length).toBeLessThan(6)
  })

  it('writes real counts from the data layer, not hard-coded strings', async () => {
    const { host } = await render('dashboard')
    const subtitles = [...host.querySelectorAll('.business-settings__nav .intelligence-provider-main small')].map((node) => node.textContent)
    expect(subtitles).toEqual([
      `${modulesForBusiness('dashboard').length} 个模块`, // 7
      /* 9 = Fed / BEA / BLS + Narwhal 三条 + 0xRouter 三条（2026-11-15 起读者可配置的补充源）。 */
      `${modulesForBusiness('calendar').flatMap((module) => module.sourceIds).length} 个源`,
      `${modulesForBusiness('sentiment').flatMap((module) => module.sourceIds).length} 个源`, // 4
      '3 类 · 12 项指标' // 组数与指标数两个数都从分组表派生，不写死
    ])
  })

  it('recounts when a source leaves the mapping', async () => {
    // 反向：源数是从数据层算的——把经济日历少挂一个源，副标题立刻跟着减一。
    const module = modulesForBusiness('calendar')[0]!
    const original = module.cells
    try {
      ;(module as unknown as { cells: typeof original }).cells = original.slice(1)
      const { host } = await render('dashboard')
      const subtitles = [...host.querySelectorAll('.business-settings__nav .intelligence-provider-main small')].map((node) => node.textContent)
      const remaining = modulesForBusiness('calendar')[0]!.cells.length
      expect(subtitles[1]).toBe(`${remaining} 个源`)
    } finally {
      ;(module as unknown as { cells: typeof original }).cells = original
    }
  })

  it('splits calendar into 官方源 / 聚合源 cards and keeps sentiment as one card', async () => {
    const calendar = await renderContent('calendar')
    /* 9 行 = Fed / BEA / BLS + Narwhal 三条 + **0xRouter 三条**。
       2026-11-15 用户改口：0xRouter 三条日历源恢复为读者可配置的补充源（只有配置了才注册定时任务）。 */
    expect(calendar.host.querySelectorAll('.business-card__row')).toHaveLength(9)
    // 日历也走两层卡片：第二层两张数据卡片，标题按注册表的 owner 分。
    const cards = [...calendar.host.querySelectorAll<HTMLElement>('[data-business-cell-card]')]
    expect(cards.map((card) => card.getAttribute('data-business-cell-card'))).toEqual(['official', 'aggregate'])
    expect(cards.map((card) => card.querySelector('.business-cell__title')?.textContent)).toEqual(['官方源', '聚合源'])
    /* 聚合源里再按**提供方**分一层（2026-11-15 读者截图：「这几个怎么没有显示他们对应的源」）：
       三条 Narwhal 落在一张标题为 Narwhal 的卡里，三条 0xRouter 落在一张标题为 0xRouter 的卡里。
       标题读投影的提供方显示名；这里没给 `providerNamesBySource`，退回注册表的 `providerDisplayName`。 */
    const providerCards = [...cards[1]!.querySelectorAll<HTMLElement>('[data-business-provider-card]')]
    expect(providerCards.map((card) => card.getAttribute('data-business-provider-card')))
      .toEqual(['provider:narwhal', 'provider:0xrouter'])
    expect(providerCards.map((card) => card.querySelector('.business-topic__title')?.textContent))
      .toEqual(['Narwhal', '0xRouter'])
    expect(providerCards.map((card) => card.querySelectorAll('.business-card__row').length)).toEqual([3, 3])
    /* 每条源都落在**自己提供方**那张卡里：0xRouter 卡里的三行必须真是 0xRouter 的三条 feed。 */
    expect([...providerCards[1]!.querySelectorAll<HTMLElement>('.business-card__row')]
      .map((row) => row.getAttribute('data-business-row')))
      .toEqual([
        'macro-calendar-0xrouter-economic-data',
        'macro-calendar-0xrouter-financial-events',
        'macro-calendar-0xrouter-central-bank-activities'
      ])
    /* 0xRouter 那条**维护用**的接入凭据源不进日历面板：它不供日历，也不许把哪张卡头挤掉。
       它要是被画进来，卡里就会出现这个名字或这个 id。 */
    expect(calendar.host.textContent).not.toContain('0xRouter 接入凭据')
    expect(calendar.host.textContent).not.toContain('0xrouter-aggregate-provider')
    // 官方源卡下面还有一层「管什么」的卡，每张里面才是源名 + 开关（用户 2026-11-11）。
    const topics = [...cards[0]!.querySelectorAll<HTMLElement>('[data-business-topic-card]')]
    expect(topics.map((topic) => topic.getAttribute('data-business-topic-card'))).toEqual(['利率决议', 'GDP / PCE', 'CPI / 就业'])
    expect(topics.map((topic) => topic.querySelector('.business-topic__title')?.textContent)).toEqual(['利率决议', 'GDP / PCE', 'CPI / 就业'])
    // 每张主题卡里是那个源的源名与开关（不是把主题和源名挤在一行）。
    for (const topic of topics) {
      expect(topic.querySelectorAll('.business-card__row')).toHaveLength(1)
      expect(topic.querySelector('.business-card__label')?.textContent).toBeTruthy()
    }
    // 卡片项是纯行：不是按钮、没有 onClick、点了不导航（用户 2026-11-11 取消点击跳转）。
    for (const row of [...calendar.host.querySelectorAll('.business-card__row')]) {
      expect(row.tagName).not.toBe('BUTTON')
      expect(row.getAttribute('role')).toBeNull()
      expect(row.getAttribute('tabindex')).toBeNull()
    }

    const sentiment = await renderContent('sentiment')
    expect(sentiment.host.querySelectorAll('.business-card__row')).toHaveLength(4)
    // 舆情只有一张第二层卡片，卡头留空（业务名已经在第一层卡头）。
    const sentimentCards = [...sentiment.host.querySelectorAll<HTMLElement>('[data-business-cell-card]')]
    expect(sentimentCards).toHaveLength(1)
    expect(sentimentCards[0]!.querySelector('.business-cell__title')).toBeNull()
    // 「舆情评分」不是源，不添行。
    expect(sentiment.host.textContent).not.toContain('舆情评分')
  })

  it('titles the aggregate cards with the provider name from the projection, never with an id', async () => {
    /* 投影给了提供方显示名就用它（与源详情同一份），注册表只是第二层；
       两层都没有就只画卡不画标题——**任何情况下不把 provider id 印给读者**。 */
    const named = await renderContent('calendar', {
      providerNamesBySource: {
        'macro-calendar-0xrouter-economic-data': '聚合数据供应商（0xRouter）',
        'macro-calendar-narwhal-economic-data': 'Narwhal'
      }
    })
    const titles = [...named.host.querySelectorAll<HTMLElement>('[data-business-provider-card] .business-topic__title')]
      .map((node) => node.textContent)
    expect(titles).toEqual(['Narwhal', '聚合数据供应商（0xRouter）'])
    expect(named.host.textContent).not.toContain('provider:')
  })
})

describe('内容区页头与卡片项的行结构', () => {
  it('draws the business title once and no stats line', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => renderWithSourcesUi(root!, createElement(BusinessSettingsContent, {
      business: 'dashboard',
      resolveText,
      sourceNames: t.sourceNames
    })))
    expect(host.querySelectorAll('.intelligence-section-title')).toHaveLength(1)
    expect(host.querySelector('.intelligence-section-title')?.textContent).toBe(t.businessTabs.dashboard)
    // 页面写「共 N 个模块」这类统计就是废话（用户 2026-11-11）：不许出现。
    expect(host.textContent).not.toContain('共')
  })

  it('renders each item as a row labeled with the source name', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => renderWithSourcesUi(root!, createElement(BusinessSettingsContent, {
      business: 'calendar',
      resolveText,
      sourceNames: t.sourceNames
    })))
    const row = host.querySelector('.business-card__row')
    // 行标签是**源名**（用户 2026-11-11）；「格名 / 源名」两列那版已经删掉，只剩一列标签。
    expect(row?.querySelector('.business-card__label')?.textContent).toBeTruthy()
    expect(row?.querySelector('.business-card__value')).toBeNull()
  })

  it('renders the dashboard as two card layers: module card, then one card per cell', async () => {
    const { host } = await renderContent('dashboard')
    // 第一层：模块卡；第二层：数据卡片（一个格一张），卡头是格名。
    const module = host.querySelector('[data-business-card="quotes"]')
    expect(module).not.toBeNull()
    const cells = [...module!.querySelectorAll<HTMLElement>('[data-business-cell-card]')]
    expect(cells.length).toBeGreaterThan(1)
    const usd = module!.querySelector<HTMLElement>('[data-business-cell-card="usd"]')
    expect(usd?.querySelector('.business-cell__title')?.textContent).toBe('美元')
    // 一个格的候选源都放进同一张数据卡片里。
    expect(usd?.querySelectorAll('[data-cell-id]')).toHaveLength(2)
    // 第二层卡片都在模块卡的网格里（整行一张；源项一行 3 个的排版由 CSS 守卫断）。
    expect(module!.querySelectorAll('.business-cell-grid > [data-business-cell-card]').length).toBe(cells.length)
  })
})

describe('采集与数据：源没开启的项', () => {
  it('disables the switch, marks the row and opens that source settings on click', async () => {
    const opened: string[] = []
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => renderWithSourcesUi(root!, createElement(BusinessSettingsContent, {
      business: 'dashboard',
      isSourceEnabled: (sourceId: string) => sourceId !== 'binance-futures-positioning',
      onCellToggle: () => undefined,
      onOpenSourceConfig: (sourceId: string) => { opened.push(sourceId) },
      resolveText,
      sourceNames: t.sourceNames
    })))
    const off = host.querySelector<HTMLElement>('[data-business-row="binance-futures-positioning"]')!
    expect(off.getAttribute('data-source-disabled')).toBe('true')
    // 开关不可编辑（antd 的 disabled 会同时带 aria-disabled）。
    expect(off.querySelector('[role="switch"]')?.getAttribute('aria-disabled')).toBe('true')
    await act(async () => { off.click() })
    expect(opened).toEqual(['binance-futures-positioning'])

    // 源开着的项：没有红框标记，点击也不跳转。
    const on = host.querySelector<HTMLElement>('[data-business-row="realmarketapi-market"]')!
    expect(on.getAttribute('data-source-disabled')).toBeNull()
    await act(async () => { on.click() })
    expect(opened).toEqual(['binance-futures-positioning'])
  })
})

describe('格键唯一', () => {
  it('has no duplicate cellId inside any module', () => {
    // 背离卡的「资金腿」撞过一次键，`divergence:*` 因此接不上。这条守全表（跨模块同名允许）。
    expect(duplicateCellIds()).toEqual([])
    // 同一 sourceId + 同一格不许在两张卡里重复（跨资产并进市场状态之后留下的那条）。
    expect(duplicateCardCells()).toEqual([])
  })
})
