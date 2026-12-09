// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'
import type { MarketAnalysisBroadcastAttempt } from '../../shared/ipc/marketAnalysisTimelineViews'
import { BroadcastAttemptsGroup, type BroadcastAttemptsGroupProps } from './BroadcastAttemptsGroup'

/**
 * 「播报尝试」复盘区（界面设计 2026-12-09 签的形态）。判据照签的六条：
 * ① 失败码必须出现在 DOM 可见文本里，不是只挂在 title/aria；
 * ② 同批按提交时刻升序、都带「第 k 次」，组头次数 = 行数；
 * ③ 这一区只读 `attempts`，已发布那一栏的 `broadcasts` 从不进来；
 * ④ 全成功默认收起、任一失败默认展开；
 * ⑤ 行内不许出现档位枚举原值；
 * ⑥ 一次都没试过 → 整块不渲染。
 */
const text = productText['zh-CN'].pages.intelligence.portal.analysisTimeline.broadcastAttempts
const resolveText = (key: string): string => resolveProductTextKey('zh-CN', key)
/** 只验证「用了统一格式化」，时区换算本身属平台；这里固定取 UTC 的 HH:mm。 */
const formatClock = (instant: string): string => instant.slice(11, 16)

const attempt = (over: Partial<MarketAnalysisBroadcastAttempt> = {}): MarketAnalysisBroadcastAttempt => ({
  id: 'a-1',
  occurredAt: '2026-12-04T12:33:00.000Z',
  triggerMode: 'manual',
  tier: 'manual',
  scheduledAt: '2026-12-04T13:30:00.000Z',
  itemCount: 3,
  items: ['ADP 就业人数', '非农就业人口', '失业率'],
  summary: '12/04 21:30 发布 · 还有 57 分钟',
  submitState: 'delivered',
  failureCode: null,
  ...over
})

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function renderGroup(props: Partial<BroadcastAttemptsGroupProps>): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(createElement(BroadcastAttemptsGroup, {
    resolveText,
    formatClock,
    timeZone: 'Asia/Shanghai',
    text,
    ...props
  })))
  return container
}

const domText = (container: HTMLElement): string => container.textContent ?? ''

describe('播报尝试复盘区', () => {
  it('shows one batch header with attempts/deliveries, and rows in submission order with 第 k 次', async () => {
    const container = await renderGroup({
      attempts: [
        attempt({ id: 'a-3', occurredAt: '2026-12-04T12:40:00.000Z' }),
        attempt({ id: 'a-2', occurredAt: '2026-12-04T12:35:00.000Z', submitState: 'failed', failureCode: 'channel-rejected' }),
        attempt({ id: 'a-1', occurredAt: '2026-12-04T12:30:00.000Z' })
      ]
    })
    expect(domText(container)).toContain('播报尝试 · 3 次')
    // 批头用的是**发布时刻**（scheduledAt），不是第一条尝试的提交时刻。
    expect(domText(container)).toContain('13:30 · 手动 · 试了 3 次，2 次交付')
    const rows = [...container.querySelectorAll<HTMLElement>('.mi-broadcast-attempts__row')]
    expect(rows.map((row) => row.querySelector('.mi-broadcast-attempts__seq')?.textContent))
      .toEqual(['第 1 次', '第 2 次', '第 3 次'])
    // 组头次数 = 行数（同一批的序号从 1 起、不靠数行数）。
    expect(rows).toHaveLength(3)
  })

  it('prints the failure code as visible text — replacing it with just “失败” must fail this test', async () => {
    const container = await renderGroup({
      attempts: [attempt({ submitState: 'failed', failureCode: 'channel-rejected' })]
    })
    const code = container.querySelector('.mi-broadcast-attempts__failure-code')
    expect(code?.textContent).toBe('channel-rejected')
    // 可见文本，不是 title/aria 挂着的。
    expect(domText(container)).toContain('channel-rejected')
    expect(code?.getAttribute('title')).toBeNull()
    // 只有失败码那几个字染红，结果是灰色那一档，不是整行 danger。
    expect(code?.className).toContain('mi-broadcast-attempts__failure-code')
    expect(container.querySelector('.mi-broadcast-attempts__row--danger')).toBeNull()
  })

  it('expands by default when any attempt failed, and stays collapsed when all were delivered', async () => {
    const failed = await renderGroup({ attempts: [attempt({ submitState: 'failed', failureCode: 'channel-rejected' })] })
    expect(failed.querySelector('.ant-collapse-header')?.getAttribute('aria-expanded')).toBe('true')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const delivered = await renderGroup({ attempts: [attempt()] })
    expect(delivered.querySelector('.ant-collapse-header')?.getAttribute('aria-expanded')).toBe('false')
    expect(domText(delivered)).toContain('1 次全部交付')
  })

  it('never prints a tier enum value — it prints the product word', async () => {
    const container = await renderGroup({
      attempts: [attempt({ tier: 'daytype', triggerMode: 'auto' }), attempt({ id: 'a-2', tier: '10min', triggerMode: 'auto' })]
    })
    expect(domText(container)).toContain('日型播报')
    expect(domText(container)).toContain('十分钟播报')
    expect(domText(container)).not.toContain('daytype')
    expect(domText(container)).not.toContain('10min')
  })

  it('makes a delivered row the only action (in the calendar), and leaves a failed row as plain text', async () => {
    const onOpenCalendar = vi.fn()
    const container = await renderGroup({
      onOpenCalendar,
      attempts: [
        attempt({ id: 'a-ok', occurredAt: '2026-12-04T12:30:00.000Z' }),
        attempt({ id: 'a-bad', occurredAt: '2026-12-04T12:31:00.000Z', submitState: 'failed', failureCode: 'channel-rejected' })
      ]
    })
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.mi-broadcast-attempts__row')]
    const action = buttons.filter((row) => row.tagName === 'BUTTON')
    expect(action).toHaveLength(1)
    expect(action[0]!.getAttribute('aria-label')).toContain('12:30')
    await act(async () => action[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    // 发布时刻在读者时区里的那个月（12-04T13:30Z → 东八区仍是 12 月）。
    expect(onOpenCalendar).toHaveBeenCalledWith('2026-12')
    // 失败行不是按钮：没有动作就不许长成可点。
    const failedRow = container.querySelector('.mi-broadcast-attempts__row:not(button)')
    expect(failedRow).not.toBeNull()
  })

  it('writes one object name, or “first … N items”, and never invents a name', async () => {
    const single = await renderGroup({ attempts: [attempt({ itemCount: 1, items: ['ADP 就业人数'] })] })
    expect(single.querySelector('.mi-broadcast-attempts__objects')?.textContent).toBe('ADP 就业人数')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const many = await renderGroup({ attempts: [attempt()] })
    expect(many.querySelector('.mi-broadcast-attempts__objects')?.textContent).toBe('ADP 就业人数 等 3 条')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    // 没有对象名的老行：只报条数，不编一个名字。
    const legacy = await renderGroup({ attempts: [attempt({ items: [], itemCount: 4 })] })
    expect(legacy.querySelector('.mi-broadcast-attempts__objects')?.textContent).toBe('4 条')
  })

  it('renders nothing at all when nothing was ever tried', async () => {
    expect((await renderGroup({ attempts: [] })).childElementCount).toBe(0)
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    expect((await renderGroup({})).childElementCount).toBe(0)
  })
})
