// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { MacroIndicatorCardFact } from '@capabilities/event-watch/browser'
import { OxWorkbenchIndicatorCards } from './OxWorkbenchIndicatorCards'

const released = '2026-12-24T13:30:00.000Z'
const baseFacts: readonly MacroIndicatorCardFact[] = [
  { metricKey: 'US.PCE.SA.YOY', state: 'provided', value: 3.8, unit: 'percent', period: '2026-11', releasedAt: released },
  { metricKey: 'US.PCE.SA.MOM', state: 'provided', value: 0.1, unit: 'percent', period: '2026-11', releasedAt: released },
  { metricKey: 'US.CORE_PCE.SA.YOY', state: 'provided', value: 3.4, unit: 'percent', period: '2026-11', releasedAt: released },
  { metricKey: 'US.CORE_PCE.SA.MOM', state: 'provided', value: 0.2, unit: 'percent', period: '2026-11', releasedAt: released }
]

let root: ReturnType<typeof createRoot> | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mount(facts: readonly MacroIndicatorCardFact[]): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<OxWorkbenchIndicatorCards facts={facts} unreadable={false} nowIso="2026-12-25T03:00:00.000Z" />)
  })
  return host
}

describe('丑牛工作台 · 核心指标轮播卡', () => {
  it('没有未来排期时也能从已发布页翻到未来页再翻回来', async () => {
    const host = await mount(baseFacts)
    expect(host.querySelector('.mk-card')?.getAttribute('data-card')).toBe('released')
    const nextButton = (): HTMLButtonElement => [...host.querySelectorAll('.mk-nav button')][1] as HTMLButtonElement
    expect(nextButton().disabled).toBe(false)
    await act(async () => { nextButton().click() })
    expect(host.querySelector('.mk-card')?.getAttribute('data-card')).toBe('upcoming')
    expect(host.textContent).toContain('暂无排期')
    const prevButton = (): HTMLButtonElement => [...host.querySelectorAll('.mk-nav button')][0] as HTMLButtonElement
    await act(async () => { prevButton().click() })
    expect(host.querySelector('.mk-card')?.getAttribute('data-card')).toBe('released')
  })

  it('同时显示盘口预期与日历源/回补共识', async () => {
    const facts = baseFacts.map((fact) => ({
      ...fact,
      next: {
        period: '2026-12', releaseAt: '2027-01-28T13:30:00.000Z',
        expected: {
          value: 3.1, provenance: 'market-implied' as const, asOf: '2026-12-25T00:00:00.000Z',
          marketUrl: 'https://polymarket.com/event/pce'
        },
        surveyExpected: { value: 3.2, asOf: '2026-12-25T01:00:00.000Z' }
      }
    }))
    const host = await mount(facts)
    expect(host.querySelector('.mk-card')?.getAttribute('data-card')).toBe('upcoming')
    expect(host.textContent).toContain('共识 3.2%')
    expect(host.textContent).toContain('有盘 · 有预期')
  })
})
