import { describe, expect, it, vi } from 'vitest'

import { marketIntelligenceServiceRoutes } from '../../../productServiceRoutes'
import { CHANNEL_DISPATCH_DUTY_METHOD, registerWorkLogIpc, type ChannelDispatchDutyPort } from './registerWorkLogIpc'

/**
 * 值班条 IPC（用户 2026-12-11）：方法与 manifest 同笔登记、只读、时区缺失就 unavailable。
 * 抓的正是踩过三次的坑——新增方法漏登记 serviceRoutes，启动即崩。
 */
describe('值班条 IPC', () => {
  it('方法名在 manifest 的 serviceRoutes 里（漏登记启动就崩）', () => {
    expect(CHANNEL_DISPATCH_DUTY_METHOD).toBe('intelligence.channelDispatchDuty')
    expect(marketIntelligenceServiceRoutes.map((route) => route.method)).toContain(CHANNEL_DISPATCH_DUTY_METHOD)
  })

  it('注入读口后：传时区回 available + 三个数；不传时区回 unavailable', async () => {
    const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
    const register = vi.fn((productId: string, method: string, handler: (payload?: unknown) => Promise<unknown>) => {
      expect(productId).toBe('market-intelligence')
      handlers.set(method, handler)
    })
    const duty: ChannelDispatchDutyPort = {
      summaryForDay: (input) => {
        expect(input.timeZone).toBe('Asia/Shanghai')
        return { today: 7, lastAt: '2026-12-11T01:00:00.000Z', failed: 2 }
      }
    }
    registerWorkLogIpc(register as never, {
      list: vi.fn(), detail: vi.fn(), statusSummary: vi.fn()
    } as never, duty)
    const handler = handlers.get(CHANNEL_DISPATCH_DUTY_METHOD)
    expect(handler).toBeDefined()
    await expect(handler!({ timeZone: 'Asia/Shanghai' })).resolves.toEqual({
      state: 'available', duty: { today: 7, lastAt: '2026-12-11T01:00:00.000Z', failed: 2 }
    })
    await expect(handler!({})).resolves.toEqual({ state: 'unavailable', reasonCode: 'timezone-missing' })
  })
})
