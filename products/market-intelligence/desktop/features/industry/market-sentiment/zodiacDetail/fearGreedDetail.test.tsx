// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FearGreedDetailBody } from './FearGreedDetailBody'
import { fearGreedDetailOf, type FearGreedDetailAnalysis } from './fearGreedDetailModel'

/**
 * 寅虎抽屉内容区的判据（用户 2026-12-12 批准 1:1 原型）：
 * 四块顺序固定；读数三行、依据行与原型同值；失效条件缺席时整块不渲染；没有结论段时走第二态。
 * 期望值取自真库 12-09 15:26 那次运行的冻结快照（指数 5、极度恐惧、-2 点、偏斜 14.6）。
 */
const TEXTS: Readonly<Record<string, string>> = Object.freeze({
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.conclusion': '结论',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.currentState': '当前状态',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.readings': '读数',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.observedAt': '数据时点',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.evidence': '依据',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.invalidation': '失效条件',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.direction': '方向',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.directionLong': '偏多',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.index': '恐惧与贪婪指数',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.band': '档位',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.change': '与上次发布',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.streak': '档内连续',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.bandMove': '跨档变化',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.skew': '期权情绪',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.divergence': '价格与情绪背离',
  'pages.intelligence.portal.dashboard.workLog.detail.tiger.unit': '分'
})

const resolveText = (key: string) => TEXTS[key] ?? key
const formatInstant = (iso: string) => iso.slice(0, 16).replace('T', ' ')

const REAL_1209: FearGreedDetailAnalysis = {
  narrative: { expectation: '仍按出清判断：指数 5 分、一年分位 0%（基数 366 天）、极端恐惧已连续 27 天。', direction: '偏多' },
  facts: [
    { metric: 'fear-greed-index', value: 5, observedAt: '2026-12-09T00:00:00.000Z' },
    { metric: 'fear-greed-band', value: 'extreme-fear', observedAt: '2026-12-09T00:00:00.000Z' },
    { metric: 'fear-greed-previous-band', value: 'extreme-fear', observedAt: '2026-12-09T00:00:00.000Z' },
    { metric: 'fear-greed-change-points', value: -2, observedAt: '2026-12-09T00:00:00.000Z' },
    { metric: 'fear-greed-band-streak-days', value: 27, observedAt: '2026-12-09T00:00:00.000Z' },
    { metric: 'option-skew-risk-reversal-points', value: 14.6, observedAt: '2026-12-09T06:50:01.338Z' },
    { metric: 'option-skew-change-5d-points', value: -10, observedAt: '2026-12-09T06:50:01.338Z' }
  ],
  scenarios: []
}

let root: Root | undefined
let host: HTMLElement | undefined

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

function render(analysis: FearGreedDetailAnalysis | undefined): HTMLElement {
  const view = fearGreedDetailOf(analysis)
  expect(view).toBeDefined()
  act(() => root!.render(createElement(FearGreedDetailBody, { view: view!, resolveText, formatInstant })))
  return host!
}

function headings(el: HTMLElement): readonly string[] {
  // 读数块的标题里还挂着「数据时点 …」，判据只取标题本名（第一个 span）。
  return [...el.querySelectorAll('.fear-greed-detail__label')].map((node) => (node.querySelector('span')?.textContent ?? node.textContent ?? '').trim())
}

function rowTexts(el: HTMLElement): readonly (readonly [string, string])[] {
  return [...el.querySelectorAll('.fear-greed-detail__row')].map((row) => [
    (row.querySelector('.fear-greed-detail__k')?.textContent ?? '').trim(),
    (row.querySelector('.fear-greed-detail__v')?.textContent ?? '').trim()
  ] as const)
}

describe('寅虎抽屉内容区', () => {
  it('四块顺序：结论 → 读数 → 依据；这次没有失效条件，所以没有那一块', () => {
    const el = render(REAL_1209)
    expect(headings(el)).toEqual(['结论', '读数', '依据'])
    const conclusion = el.querySelector('.fear-greed-detail__score')
    expect(conclusion?.textContent).toBe('5')
    expect(el.querySelector('.fear-greed-detail__band')?.textContent).toBe('极端恐惧')
    expect(el.querySelector('.fear-greed-detail__say')?.textContent).toBe('仍按出清判断：指数 5 分、一年分位 0%（基数 366 天）、极端恐惧已连续 27 天。')
  })

  it('六行标签与值与原型同值（读数三行 + 依据两行）', () => {
    const el = render(REAL_1209)
    expect(rowTexts(el)).toEqual([
      ['恐惧与贪婪指数', '5'],
      ['档位', '极端恐惧'],
      ['与上次发布', '-2 点'],
      ['跨档变化', '未跨档 · -2 点'],
      ['期权情绪', '25Δ 偏斜 14.6 点 · 5 日 -10 点']
    ])
  })

  it('每行时点各自带、不共用：指数 12-09 00:00、偏斜 12-09 06:50', () => {
    const el = render(REAL_1209)
    const times = [...el.querySelectorAll('.fear-greed-detail__row')].map((row) => (row.querySelector('.fear-greed-detail__t')?.textContent ?? '').trim())
    expect(times[0]).toBe('2026-12-09 00:00')
    expect(times[4]).toBe('2026-12-09 06:50')
  })

  it('有结构化失效条件时画最后一块，原样引用不改写', () => {
    const el = render({
      ...REAL_1209,
      scenarios: [{ invalidation: 'BTC ETF 20 日累计净流入跌破 -61.81 亿美元，流出重新加速，修复判断失效。' }]
    })
    expect(headings(el)).toEqual(['结论', '读数', '依据', '失效条件'])
    expect(el.querySelector('.fear-greed-detail__invalidation')?.textContent).toBe('BTC ETF 20 日累计净流入跌破 -61.81 亿美元，流出重新加速，修复判断失效。')
  })

  it('没有结论段时走第二态：最上只放当前状态（档位/与上次发布/档内连续），失效条件不画', () => {
    const el = render({
      ...REAL_1209,
      narrative: undefined,
      scenarios: [{ invalidation: '这条不该被画出来：没有判断可失效。' }]
    })
    expect(headings(el)).toEqual(['当前状态', '读数', '依据'])
    const rows = rowTexts(el)
    expect(rows.slice(0, 3)).toEqual([
      ['档位', '极端恐惧'],
      ['与上次发布', '-2 点'],
      ['档内连续', '27 天']
    ])
    expect(el.querySelector('.fear-greed-detail__invalidation')).toBeNull()
  })

  it('有背离事实才画背离行；没有就不画', () => {
    const withDivergence = render({
      ...REAL_1209,
      facts: [...REAL_1209.facts, { metric: 'divergence-liquidity-leverage', value: 'bearish', observedAt: '2026-12-07T16:00:00.002Z' }]
    })
    expect(rowTexts(withDivergence)).toContainEqual(['价格与情绪背离', 'liquidity-leverage · 看空'])
    act(() => root!.unmount())
    root = createRoot(host!)
    const without = render(REAL_1209)
    expect(rowTexts(without).map((row) => row[0])).not.toContain('价格与情绪背离')
  })

  it('连指数都没有：整页不产出视图（空态由外壳处理，不画假结论）', () => {
    expect(fearGreedDetailOf({ facts: [] })).toBeUndefined()
  })
})
