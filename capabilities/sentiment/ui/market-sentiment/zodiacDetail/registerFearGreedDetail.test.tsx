// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { registerHallDetailDefault, resolveHallDetailContent, resetHallDetailContentsForTest, type HallDetailView } from '@platform/agent-hall/desktop/detailRegistry'
import { registerFearGreedDetail } from './registerFearGreedDetail'

/**
 * 注册判据：注册后 `zodiac-tiger` 解析得到本线的内容区；内容区只画内容——
 * 头像、标题、状态药丸、关闭键都由骨架抽屉持有，组件里不许出现。
 */
const KEY = 'pages.intelligence.portal.dashboard.workLog.detail.tiger'
const TEXTS: Readonly<Record<string, string>> = Object.freeze({
  [`${KEY}.conclusion`]: '结论',
  [`${KEY}.readings`]: '读数',
  [`${KEY}.observedAt`]: '数据时点',
  [`${KEY}.evidence`]: '依据',
  [`${KEY}.direction`]: '方向',
  [`${KEY}.directionLong`]: '偏多',
  [`${KEY}.index`]: '恐惧与贪婪指数',
  [`${KEY}.bandLabel`]: '档位',
  [`${KEY}.change`]: '与上次发布',
  [`${KEY}.bandMove`]: '跨档变化',
  [`${KEY}.skew`]: '期权情绪',
  [`${KEY}.unit`]: '分',
  [`${KEY}.band.extremeFear`]: '极端恐惧',
  [`${KEY}.value.number`]: '{value}',
  [`${KEY}.value.points`]: '{points} 点',
  [`${KEY}.value.bandSame`]: '未跨档 · {points} 点',
  [`${KEY}.value.skew`]: '25Δ 偏斜 {points} 点 · 5 日 {change} 点'
})

const resolveText = (key: string) => TEXTS[key] ?? ''

function detailWithAnalysis(): HallDetailView {
  return {
    workKey: 'run:mi-ar-test',
    // 只有一条记录：`analysis` 是殿开发落的可选块，这里按它的形状模拟。
    items: [{ actorKey: 'zodiac-tiger' } as never],
    bodyState: 'ok',
    analysis: {
      narrative: { expectation: '仍按出清判断：指数 5 分、极端恐惧已连续 27 天。', direction: '偏多' },
      facts: [
        { metric: 'fear-greed-index', value: 5, observedAt: '2026-12-09T00:00:00.000Z' },
        { metric: 'fear-greed-band', value: 'extreme-fear', observedAt: '2026-12-09T00:00:00.000Z' },
        { metric: 'fear-greed-previous-band', value: 'extreme-fear', observedAt: '2026-12-09T00:00:00.000Z' },
        { metric: 'fear-greed-change-points', value: -2, observedAt: '2026-12-09T00:00:00.000Z' },
        { metric: 'option-skew-risk-reversal-points', value: 14.6, observedAt: '2026-12-09T06:50:01.338Z' }
      ]
    }
  } as HallDetailView
}

let root: Root | undefined
let host: HTMLElement | undefined

beforeEach(() => {
  resetHallDetailContentsForTest()
  registerFearGreedDetail()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
  resetHallDetailContentsForTest()
})

describe('寅虎详情内容注册', () => {
  it('注册后 zodiac-tiger 有内容区；别的生肖没有', () => {
    expect(resolveHallDetailContent('zodiac-tiger')).toBeDefined()
    expect(resolveHallDetailContent('zodiac-rat')).toBeUndefined()
  })

  it('内容区只画内容：不画标题、状态药丸、关闭键（这些归骨架抽屉）', () => {
    const renderer = resolveHallDetailContent('zodiac-tiger')!
    const rendered = renderer(detailWithAnalysis(), resolveText)
    if (rendered === null) throw new Error('expected tiger detail content')
    act(() => {
      root!.render(createElement(ShellLanguageProvider, { language: 'zh-CN', children: createElement(ShellTimeZoneProvider, { timeZone: 'Asia/Shanghai', children: rendered }) }))
    })
    expect(host!.querySelector('.fear-greed-detail')).not.toBeNull()
    expect(host!.querySelector('h1')).toBeNull()
    expect(host!.querySelector('[role="dialog"]')).toBeNull()
    expect(host!.querySelector('button')).toBeNull()
    // 时点按显示时区格式化（UTC 00:00 → 上海 08:00）。
    const times = [...host!.querySelectorAll('.fear-greed-detail__t')].map((node) => node.textContent ?? '')
    expect(times[0]).toContain('08:00')
  })

  it('没有 analysis 块时退回通用默认块，不是空槽（不画假数据）', () => {
    registerHallDetailDefault('zodiac-tiger', () => createElement('div', { 'data-probe': 'default-block' }, '默认字段块'))
    const renderer = resolveHallDetailContent('zodiac-tiger')!
    const bare = { workKey: 'run:x', items: [{ actorKey: 'zodiac-tiger' } as never], bodyState: 'ok' } as HallDetailView
    const element = renderer(bare, resolveText)
    expect(element).not.toBeNull()
    act(() => { root!.render(element) })
    expect(host!.querySelector('[data-probe="default-block"]')).not.toBeNull()
    expect(host!.querySelector('.fear-greed-detail')).toBeNull()
  })
})
