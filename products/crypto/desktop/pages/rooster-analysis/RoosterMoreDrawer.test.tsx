// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { RoosterCallView, RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { resolveProductTextKey } from '../../shared/i18n/productTextTable'
import { RoosterMoreDrawer } from './RoosterMoreDrawer'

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

const at = '2026-12-26T00:00:00.000Z'
const resolveText = (key: string, params?: Readonly<Record<string, string | number>>): string => {
  const value = key.split('.').at(-1) ?? key
  return params === undefined ? value : `${value}(${Object.values(params).join(',')})`
}
const zh = (key: string, params?: Readonly<Record<string, string | number>>): string => resolveProductTextKey('zh-CN', key, params)

function call(overrides: Partial<RoosterCallView> = {}): RoosterCallView {
  return {
    instrument: 'btc', symbol: 'BTCUSDT', priceBasis: { kind: 'spot', quoteCurrency: 'USDT' }, startPrice: 90200,
    direction24h: 'bearish', allocation24h: 'normal', noCallReason24h: null, noCallReason24hCode: null,
    direction7d: 'bullish', direction30d: 'bullish', confidence: 'low', confidenceReasonCodes: ['direction-opposite'],
    keyLevels: { above: { price: 92400, basis: '24h-high', observedAt: at }, below: null },
    invalidation: [{ sentence: '1 小时收在 92,400 以上就不算数' }],
    status: 'pending-review', statusDetail: null, why: '实际利率与美元走强',
    watchpoints: [{ horizon: '24h', text: '盯 92,400', windowEnd: at }],
    counterEvidence: null, weighBack: null, flipConditions: [],
    changeSinceLast: { kind: 'flip', text: '改口', previousDirection: 'bullish', currentDirection: 'bearish' },
    comparison: {
      previous: { direction24h: 'bullish', allocation24h: 'less', upper: 93000, lower: 89500, why: '旧理由' },
      current: { direction24h: 'bearish', allocation24h: 'normal', upper: 92400, lower: null, why: '新理由' }
    },
    expiresAt: { '24h': at, '7d': at, '30d': at },
    ...overrides
  }
}

function revision(): RoosterRevisionView {
  return {
    recordId: 'rec-1', version: 2, latestVersion: 2,
    versions: [{ version: 2, publishedAt: at, manualRefresh: true }, { version: 1, publishedAt: at, manualRefresh: false }],
    scheduledFor: at, publishedAt: at, dataCutoff: at, manualRefresh: true, canRefresh: true, generating: false,
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    calls: [call()],
    mainline: { state: 'unavailable', links: [], dominantDriver: null, impacts: [] },
    tape: { state: 'unavailable', reasonCode: 'x' },
    meeting: { state: 'empty' },
    readings: { state: 'available', asOf: at, domains: [], cards: [] },
    charts: { state: 'available', asOf: at, price: [], domains: [] },
    intraday: { state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: [], reviews: [] },
    reviewSummary: { state: 'illustrative' },
    missingData: [],
    diff: { fromVersion: 1, toVersion: 2, lines: ['BTC：24 小时 看跌 → 看涨'] }
  }
}

function mount(node: ReturnType<typeof createElement>): void {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => { root?.render(node) })
}

describe('酉鸡版本与记录抽屉', () => {
  it('判断记录显示 recordId；和上次比有完整对照；版本差异默认收起', async () => {
    mount(createElement(RoosterMoreDrawer, { open: true, onClose: () => undefined, revision: revision(), resolveText }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const text = document.body.textContent ?? ''
    expect(text).toContain('rec-1')
    expect(text).toContain('slot')
    expect(text).toContain('旧理由')
    expect(text).toContain('新理由')
    expect(text).not.toContain('BTC：24 小时 看跌 → 看涨')
    const toggle = [...document.querySelectorAll('button')].find((button) => button.textContent === 'showDiff')
    expect(toggle).toBeDefined()
    act(() => { toggle?.click() })
    expect(document.body.textContent).toContain('BTC：24 小时 看跌 → 看涨')
  })

  it('依据卡：empty/closed/disabled 有文案；每项出处显示来源名', async () => {
    const base = revision()
    const rich: RoosterRevisionView = {
      ...base,
      readings: {
        state: 'available', asOf: at, domains: [],
        cards: [
          { key: 'rates', label: '利率', state: 'available', items: [{ key: 'us-10y-yield:us-treasury', label: '美债 10 年期收益率 · 美债利率', value: '4.28%', observedAt: at, sourceLabel: '辰龙 · 利率 · 截至 08:00', state: 'available' }] },
          { key: 'usd', label: '美元', state: 'empty', items: [] },
          { key: 'gold', label: '黄金', state: 'closed', items: [] },
          { key: 'ndx', label: '纳指', state: 'disabled', items: [] }
        ]
      }
    }
    mount(createElement(RoosterMoreDrawer, { open: true, onClose: () => undefined, revision: rich, resolveText: zh }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const text = document.body.textContent ?? ''
    expect(text).toContain('确实没有')
    expect(text).toContain('休市')
    expect(text).toContain('未启用')
    expect(text).toContain('辰龙 · 利率 · 截至 08:00')
  })

  it('8 节按设计稿顺序；盘中异动仅在有复判时放在缺的数据与边界之间', async () => {
    mount(createElement(RoosterMoreDrawer, { open: true, onClose: () => undefined, revision: revision(), resolveText: zh }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const titles = [...document.querySelectorAll('.sheet-body .sheet-sec > .panel > .panel-h h2')].map((node) => node.textContent ?? '')
    expect(titles).toEqual(['依据', '和上次比', '最有力的反证 + 为什么仍然这么看', '反过来会怎样', '版本与差异', '判断记录', '缺的数据', '边界与免责'])
    expect(document.querySelectorAll('.sheet-body .sheet-sec')).toHaveLength(8)
    expect(document.querySelector('.evidence')).not.toBeNull()
    expect(document.querySelector('.cmp-grid')).not.toBeNull()
    expect(document.querySelector('.kv')).not.toBeNull()
    expect(document.querySelector('.gap-list')).not.toBeNull()
  })

  it('有复判时盘中异动节插在缺的数据之后、边界与免责之前', async () => {
    const base = revision()
    const withReview: RoosterRevisionView = {
      ...base,
      intraday: {
        state: 'available', checked: true, lastCheckedAt: at, uncheckedCategories: [],
        reviews: [{ reviewId: 'r1', triggeredAt: at, anomalies: [], happened: '发生了', implication: '意味着', standing: [{ instrument: 'btc', verdict: 'holds' }], watchNext: '盯着', dataCutoff: at, status: 'succeeded' }]
      }
    }
    mount(createElement(RoosterMoreDrawer, { open: true, onClose: () => undefined, revision: withReview, resolveText: zh }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const titles = [...document.querySelectorAll('.sheet-body .sheet-sec > .panel > .panel-h h2')].map((node) => node.textContent ?? '')
    expect(titles).toEqual(['依据', '和上次比', '最有力的反证 + 为什么仍然这么看', '反过来会怎样', '版本与差异', '判断记录', '缺的数据', '盘中异动', '边界与免责'])
  })

  it('抽屉外壳是设计 .sheet：对话框 a11y 合同、焦点陷阱、Esc/遮罩/关闭钮与滚动锁', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = '更多内容'
    document.body.append(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)
    const onClose = vi.fn()
    mount(createElement(RoosterMoreDrawer, { open: true, onClose, revision: revision(), resolveText: zh }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.classList.contains('sheet')).toBe(true)
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('版本与记录')
    expect(document.querySelector('.ant-drawer')).toBeNull()
    expect(document.querySelector('.sheet .sheet-close')?.classList.contains('icon-button')).toBe(true)
    expect(document.querySelector('.sheet .pill.info')?.textContent).toContain('当前查看')
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement).toBe(document.querySelector('.sheet .sheet-close'))

    const focusables = [...document.querySelectorAll('.sheet button')]
    expect(focusables.length).toBeGreaterThanOrEqual(2)
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })) })
    expect(document.activeElement).toBe(focusables[focusables.length - 1])
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })) })
    expect(document.activeElement).toBe(focusables[0])

    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => { document.querySelector('.sheet-mask')?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(2)
    act(() => { (focusables[0] as HTMLButtonElement).click() })
    expect(onClose).toHaveBeenCalledTimes(3)

    act(() => { root?.unmount() })
    root = undefined
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe(trigger)
  })
})
