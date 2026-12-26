// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { PolicyPathReadResult } from '@capabilities/macro-research/ui'

import { DragonWorkbenchRatePathLive } from './DragonWorkbenchRatePathLive'

type PolicyPathReading = Extract<PolicyPathReadResult, Readonly<{ state: 'available' }>>['reading']

const distribution = {
  'cut-50-plus': 0,
  'cut-25': 0.016,
  'no-change': 0.144,
  'hike-25': 0.84,
  'hike-50-plus': 0
} as const

const reading: PolicyPathReading = {
  meetingDate: '2099-12-23',
  meetingAt: '2099-12-23T03:00:00.000Z',
  daysUntilMeeting: 26_800,
  hasProjectionMaterials: true,
  phase: { kind: 'normal' },
  staleness: 'live',
  targetRange: { lowerPercent: 3.75, upperPercent: 4 },
  sep: { asOf: '2026-12-09', medianCurrentYear: 4.1, sourceUrl: 'https://example.invalid/sep' },
  lastDecision: { vote: { for: 10, against: 2 }, outcome: 'no-change' },
  probability: {
    venue: 'Polymarket',
    asOf: '2026-12-25T02:30:00.000Z',
    outcome: 'hike-25',
    value: 0.84,
    changeInPp24h: -0.4,
    distribution,
    comparison: {
      day: {
        'cut-50-plus': 0,
        'cut-25': 0.015,
        'no-change': 0.141,
        'hike-25': 0.844,
        'hike-50-plus': 0
      }
    }
  }
}

let container: HTMLDivElement | undefined
let root: Root | undefined

afterEach(() => {
  if (root !== undefined) {
    const current = root
    root = undefined
    act(() => { current.unmount() })
  }
  container?.remove()
  container = undefined
  document.body.replaceChildren()
})

function mount(): HTMLDivElement {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => {
    root?.render(createElement(DragonWorkbenchRatePathLive, {
      reading,
      readAt: '2026-12-25T02:31:00.000Z',
      locale: 'zh-CN'
    }))
  })
  return container
}

describe('辰龙工作台利率路径卡（设计稿）', () => {
  it('标题行带归属与采样信息，主读数是 概率 + 档位 + 较上一日', () => {
    const dom = mount()
    expect(dom.querySelector('.pc-h b')?.textContent).toBe('利率路径')
    expect(dom.querySelector('.pc-h .owner')?.textContent).toBe('辰龙 · 宏观利率')
    expect(dom.querySelector('.pc-h .pc-sub')?.textContent).toContain('约 10 分钟')
    expect(dom.querySelector('.pc-h .pc-sub')?.textContent).toContain('Polymarket')
    expect(dom.querySelector('.pc-big')?.textContent).toBe('84.0%')
    expect(dom.querySelector('.pc-v')?.textContent).toBe('加息 25bp')
    expect(dom.querySelector('.pc-chg')?.textContent).toBe('-0.4pp')
    // 负数（加息概率下行）在设计稿里是绿色（类名 up，与总览卡同一语义：上行偏鹰红、下行偏鸽绿）。
    expect(dom.querySelector('.pc-chg')?.className).toContain('up')
    expect(dom.querySelector('.pc-muted')?.textContent).toBe('较上一日')
  })

  it('分段条与图例按档名 + 概率 + 较上一日，其余档列出所含档位', () => {
    const dom = mount()
    expect([...dom.querySelectorAll<HTMLElement>('.pc-bar i')].map((node) => node.style.width)).toEqual(['84%', '14.4%', '1.6%'])
    const legend = [...dom.querySelectorAll<HTMLElement>('.pc-legend > span')].map((node) => node.textContent?.replace(/\s+/g, ' ').trim())
    expect(legend[0]).toContain('加息 25bp 84.0% -0.4pp')
    expect(legend[1]).toContain('维持 14.4% +0.3pp')
    expect(legend[2]).toContain('其余 1.6% +0.1pp')
    expect(legend[2]).toContain('含')
    expect(legend[2]).toContain('降息 25bp')
    expect(legend[2]).toContain('加息 50bp 以上')
  })

  it('四条事实与底部口径说明按设计稿排版（说明收进 ⓘ，正文不铺开）', async () => {
    const dom = mount()
    const facts = [...dom.querySelectorAll('.pc-kv')].map((node) => node.textContent)
    expect(facts[0]).toContain('下次会议')
    expect(facts[0]).toMatch(/还有 \d+ 天/)
    expect(facts[1]).toBe('政策区间3.75 – 4.00%')
    expect(facts[2]).toContain('SEP 中位')
    expect(facts[2]).toContain('4.1%')
    expect(facts[3]).toBe('上次投票维持 · 10–2')
    const note = dom.querySelector('.pc-note')
    expect(note?.textContent).not.toContain('分段概率合计 = 100%')
    const help = note?.querySelector<HTMLButtonElement>('button[aria-label="查看说明"]')
    expect(help).not.toBeNull()
    await act(async () => { help!.click(); await Promise.resolve() })
    expect(document.body.textContent).toContain('分段概率合计 = 100%')
  })
})
