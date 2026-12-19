// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'

import type { CrossAssetReading } from '../../../../contracts/crossAssetObservationContracts'
import { productText } from '../../../shared/i18n/productText'
import { CrossAssetReadingLine } from './CrossAssetReadingLine'
import { marketWatchText } from '@capabilities/market-watch/ui'

/**
 * 图下那条判读脚注（设计 142 §6，读者选 B1）。
 *
 * 这里钉三件读者会依赖的事：五句话说得出口、**ρ 只在 24H 出现**（它在别的窗口就是把两个周期混进一句话）、
 * 以及判不出来时**说清是哪条腿**而不是硬判。
 */
const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
const reading = (overrides: Partial<CrossAssetReading> = {}): CrossAssetReading => ({
  state: 'judged', window: '24h', scenario: 'risk-off',
  legs: [
    { leg: 'dxy', direction: 'up', returnPercent: 0.42 }, { leg: 'gold', direction: 'up', returnPercent: 0.86 },
    { leg: 'index', direction: 'down', returnPercent: -1.12 }, { leg: 'btc', direction: 'down', returnPercent: -1.84 }
  ],
  refuted: [{ scenario: 'discount-rate', leg: 'gold' }],
  correlation: { state: 'available', value: 0.68, sampleCount: 288, expectedCount: 288, window: '24h', interval: '5m' },
  relativeReturns: { btcMinusIndex: -0.72, ethMinusBtc: -0.47 }, notices: [],
  ...overrides
} as CrossAssetReading)

/** 组件的其余测试都用真实挂载；这里同样，避免把断言建立在另一套渲染器上。 */
async function host(value: CrossAssetReading): Promise<HTMLDivElement> {
  const element = document.createElement('div')
  document.body.append(element)
  const root = createRoot(element)
  await act(async () => root.render(createElement(CrossAssetReadingLine, { reading: value, text })))
  return element
}

it('says the verdict in plain words, with the scenario the reader would name', async () => {
  const body = await host(reading())
  expect(body.querySelector('[data-reading-scenario]')?.textContent)
    .toBe(`${text.reading.verdict.split('{scenario}')[0]}${text.reading.scenarios['risk-off']}${text.reading.verdict.split('{scenario}')[1].split('{story}')[0]}${text.reading.stories['risk-off']}`)
  expect(body.querySelector('[data-reading-scenario]')?.textContent).toContain('美元和黄金被买')
})

it('names the leg that does not fit, with its own number', async () => {
  const item = (await host(reading())).querySelector('[data-reading-refuted="discount-rate"]')
  expect(item?.textContent).toContain(text.reading.scenarios['discount-rate'])
  expect(item?.textContent).toContain(text.reading.legs.gold)
  // 方向已经由「涨了」说出来，数字不再带符号（评审 ⑤）。
  expect(item?.textContent).toContain('0.86%')
  expect(item?.textContent).not.toContain('+0.86%')
})

it('carries the correlation with its own horizon, and says when there is no backing', async () => {
  const backed = (await host(reading())).querySelector('[data-reading-correlation]')
  expect(backed?.textContent).toBe('ρ 0.68 · 24h·5m · 288/288')
  const unbacked = (await host(reading({ correlation: { state: 'unavailable', reason: 'insufficient' } } as never))).querySelector('[data-reading-correlation]')
  expect(unbacked?.textContent).toBe(text.reading.correlationUnavailable)
})

it('says what the legs were substituted with', async () => {
  expect((await host(reading({ notices: ['index-proxy'] }))).querySelector('[data-reading-notice="index-proxy"]')?.textContent)
    .toBe(text.reading.notices['index-proxy'])
})

it('refuses outside 24h, and shows no correlation beside a window it does not belong to', async () => {
  // ρ 恒为 24h·5m：放在 1H/7D 判读旁边就是混周期，所以这里连它都不显示。
  const body = await host({ state: 'undetermined', reason: 'window-not-judged', refuted: [] })
  expect(body.querySelector('[data-reading-reason="window-not-judged"]')?.textContent).toBe(text.reading.undetermined['window-not-judged'])
  expect(body.querySelector('[data-reading-correlation]')).toBeNull()
})

it('refuses with the leg named when a leg has no value, and when it is stale', async () => {
  const missing = await host({ state: 'undetermined', reason: 'legs-missing', leg: 'gold', refuted: [] })
  expect(missing.querySelector('[data-reading-reason="legs-missing"]')?.textContent).toContain(text.reading.legs.gold)
  // 缺腿那句不再写「数据不足，暂不判」：说缺哪条、判不出哪一档。
  expect(missing.querySelector('[data-reading-reason="legs-missing"]')?.textContent)
    .toBe(text.reading.undetermined['legs-missing'].replace('{leg}', text.reading.legs.gold))
  const stale = await host({ state: 'undetermined', reason: 'stale', leg: 'btc', refuted: [] })
  expect(stale.querySelector('[data-reading-reason="stale"]')?.textContent).toContain(text.reading.legs.btc)
})

it('with one leg missing, still says what the other legs rule out', async () => {
  // 用户 2026-11-24 的截图：美元这一窗没有数据，纳指在涨 → 要求纳指走平的「加密独立」不成立。
  const ruled = await host({
    state: 'undetermined', reason: 'legs-missing', leg: 'dxy',
    refuted: [{ scenario: 'crypto-specific', leg: 'index' }]
  })
  const items = [...ruled.querySelectorAll('li[data-reading-ruled-out]')]
  expect(items).toHaveLength(1)
  const sentence = items[0]?.textContent ?? ''
  expect(sentence).toContain(text.reading.scenarios['crypto-specific'])
  expect(sentence).toContain(text.reading.legs.index)
  // 这是「能排除」，不是「最接近」：缺腿时不给最近的那一档，因为那一档根本没判。
  expect(ruled.querySelector('[data-reading-nearest]')).toBeNull()
  expect(ruled.querySelector('[data-reading-reason="legs-missing"]')).not.toBeNull()
})

/**
 * 没有命中任何一个剧本时**整块不显示**（用户 2026-11-26 的截图）：「怎么读」标题、看不出是哪一种、
 * 兜底描述、最接近的那一条——整块都在复述「什么都没发生」，占掉一整行只换来一句没有消息。
 *
 * 边界：缺腿 / 数据停更 / 窗口不判 **仍要显示**——那三种是在说「为什么判不出」，是内容，不是空话。
 */
it('shows nothing at all when no scenario matched', async () => {
  const none = await host({ state: 'undetermined', reason: 'no-match', refuted: [] })
  expect(none.querySelector('[data-cross-asset-region="reading"]')).toBeNull()
  expect(none.textContent).toBe('')
  // 有「最接近的那一条」时也一样：不许只留半块、也不许留个空壳。
  const nearest = await host({ state: 'undetermined', reason: 'no-match', refuted: [{ scenario: 'risk-on', leg: 'dxy' }] })
  expect(nearest.querySelector('[data-cross-asset-region="reading"]')).toBeNull()
  expect(nearest.textContent).toBe('')
})

it('still says why it cannot judge when a leg is missing, stale, or the window is not judged', async () => {
  const cases = [
    { state: 'undetermined', reason: 'legs-missing', leg: 'gold', refuted: [] },
    { state: 'undetermined', reason: 'stale', leg: 'btc', refuted: [] },
    { state: 'undetermined', reason: 'window-not-judged', refuted: [] }
  ] as const
  for (const value of cases) {
    const body = await host(value as never)
    expect(body.querySelector('[data-cross-asset-region="reading"]'), value.reason).not.toBeNull()
    expect(body.querySelector('[data-reading-reason]')?.textContent, value.reason).not.toBe('')
  }
})

it('is one footnote spanning the panel, not a card, and the correlation closes it at the right edge', async () => {
  // happy-dom 没有版面：几何只能断言成 CSS 规则与 DOM 顺序（设计 142 §7.11）。
  const css = readFileSync('capabilities/market-watch/ui/CrossAssetObservationPanel.css', 'utf8')
  const rule = css.slice(css.indexOf('.mi-cross-asset__reading {')).split('}')[0]!
  expect(rule).toContain('grid-column: 1 / -1')
  expect(rule).toContain('border-top: 1px solid var(--mi-cross-asset-line)')
  expect(rule).not.toContain('border-radius')
  expect(rule).not.toContain('background')
  const correlation = css.slice(css.indexOf('.mi-cross-asset__reading-correlation')).split('}')[0]!
  expect(correlation).toContain('margin-left: auto')
  // 顺序就是 DOM 顺序：这块不再用 order 覆盖，否则"看起来的顺序"会和读屏/测试看到的顺序不一致（评审 ②）。
  expect(rule).not.toContain('order:')
  expect(css).not.toContain('.mi-cross-asset__reading-verdict { order:')
  expect(css).not.toContain('[data-reading-notice] { order:')
  // 原型里的强调：剧本名带强调色，而强调色必须是命名的 token（本文件不许出现字面色值）。
  const emphasis = css.slice(css.indexOf('.mi-cross-asset__reading-verdict b')).split('}')[0]!
  expect(emphasis).toContain('color: var(--mi-cross-asset-accent)')
  expect(css).toContain('--mi-cross-asset-accent: var(--mi-dashboard-lime)')
  expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  const body = await host(reading())
  const section = body.querySelector('[data-cross-asset-region="reading"]')
  expect(section?.tagName).toBe('SECTION')
  expect([...section!.children].map(child => child.className))
    .toEqual(['', 'mi-cross-asset__reading-verdict', 'mi-cross-asset__reading-refuted', 'mi-cross-asset__reading-relative', 'mi-cross-asset__reading-correlation'])
})

it('keeps every word in the product text, so no sentence is baked into the component', () => {
  const source = readFileSync('products/market-intelligence/desktop/features/industry/cross-asset/CrossAssetReadingLine.tsx', 'utf8')
  // The component may not contain Chinese literals: the copy lives in `productText`, both locales.
  expect(source.replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(/[\u4e00-\u9fa5]/)
})
