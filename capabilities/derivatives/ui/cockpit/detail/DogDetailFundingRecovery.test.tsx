// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { DogDetailPage } from '@capabilities/derivatives/ui'
import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../../../contracts/publicQueryMethods'
import { FUNDING_RATE_HISTORY_RETRY_DELAYS_MS } from '../../read/useDashboardFundingRateHistory'

/**
 * 详情页资金费率一路的恢复回归（2026-12-25）：主进程卡顿使一次读撞上 10 秒 deadline 被判
 * unavailable 后，面板原先只在该路与定位一路都失败时才有可见重试入口——定位正常、只费率失败时
 * 永远停在「未接」。现在 hook 在失败后有限次自动重读，面板无需新增可见元素即可恢复显示费率。
 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub

const AS_OF = '2026-12-22T10:00:00.000Z'
const FUNDING_METHOD = DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory
const fundingResult = (asOf: string) => ({
  state: 'available', asOf,
  btc: [{ observedAt: '2026-12-22T09:00:00.000Z', ratePercent: 0.01 }],
  eth: [{ observedAt: '2026-12-22T09:00:00.000Z', ratePercent: -0.02 }]
})

const mounted: Array<{ root: ReturnType<typeof createRoot>; host: HTMLElement }> = []
afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await act(async () => { item.root.unmount() })
    item.host.remove()
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('戌狗详情页：资金费率读失败后自动重读恢复显示', () => {
  it('首次读失败显示未接 → 自动重读成功 → 费率格显示 +0.01000%', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const globals = window as unknown as { platform?: unknown; ResizeObserver?: unknown }
    const original = globals.platform
    let fundingCalls = 0
    globals.platform = {
      products: {
        invoke: (_productId: string, method: string, payload?: { asOf?: string }) => {
          if (method === FUNDING_METHOD) {
            fundingCalls += 1
            if (fundingCalls === 1) return Promise.reject(new Error('ipc stalled'))
            return Promise.resolve(fundingResult(payload?.asOf ?? AS_OF))
          }
          return new Promise(() => undefined)
        }
      },
      agentHall: { list: () => new Promise(() => undefined) }
    }
    try {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      mounted.push({ root, host })
      await act(async () => {
        root.render(createElement(ShellTimeZoneProvider, {
          timeZone: 'UTC',
          children: createElement(DogDetailPage, { now: () => new Date(AS_OF) })
        }))
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })

      expect(fundingCalls).toBe(1)
      const failed = host.querySelector('.oi-card.btc .oi-fr b')?.textContent ?? ''
      expect(failed).toContain('未接')

      await act(async () => { await vi.advanceTimersByTimeAsync(FUNDING_RATE_HISTORY_RETRY_DELAYS_MS[0]!) })
      expect(fundingCalls).toBe(2)
      const recovered = host.querySelector('.oi-card.btc .oi-fr b')?.textContent ?? ''
      expect(recovered).toContain('+0.01000%')
      expect(recovered).not.toContain('未接')
    } finally {
      globals.platform = original
    }
  })
})
