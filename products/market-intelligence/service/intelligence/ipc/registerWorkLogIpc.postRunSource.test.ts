import { describe, expect, it, vi } from 'vitest'

import { marketIntelligenceServiceRoutes } from '../../../productServiceRoutes'
import { WORK_LOG_IPC_METHODS } from '../../../contracts/workLogIpcMethods'
import { registerWorkLogIpc } from './registerWorkLogIpc'

/**
 * 发帖记录 IPC（2026-12-12）：殿抽屉要的正文／留痕／投递尝试走只读读口。
 *
 * 抓三件：
 * - 方法必须在 manifest 的 serviceRoutes 里（漏登记＝启动即崩，踩过三次）；
 * - 端口没注入回 `unavailable`（「读不到」），**不是** `source: null`（「没有记录」）；
 * - 帖子库里确实没有这一单 → `available + source: null`。
 */
function registrar() {
  const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
  const register = vi.fn((productId: string, method: string, handler: (payload?: unknown) => Promise<unknown>) => {
    expect(productId).toBe('market-intelligence')
    handlers.set(method, handler)
  })
  return { handlers, register }
}

const workLog = { list: vi.fn(), detail: vi.fn(), statusSummary: vi.fn(), completeness: vi.fn() }

describe('发帖记录 IPC', () => {
  it('方法名在 serviceRoutes 里（漏登记启动就崩）', () => {
    expect(WORK_LOG_IPC_METHODS.postRunSource).toBe('workLog.postRunSource')
    expect(marketIntelligenceServiceRoutes.map((route) => route.method)).toContain('workLog.postRunSource')
  })

  it('有记录：available + source 原样带回', async () => {
    const { handlers, register } = registrar()
    const source = { post: { postId: 'post-1' }, traces: {}, attempts: [] }
    registerWorkLogIpc(register as never, workLog as never, undefined, () => source as never)
    const handler = handlers.get('workLog.postRunSource')!
    await expect(handler({ requestKey: 'post-1' })).resolves.toEqual({ state: 'available', source })
  })

  it('帖子库里没有这一单：available + source null（不是 unavailable）', async () => {
    const { handlers, register } = registrar()
    registerWorkLogIpc(register as never, workLog as never, undefined, () => null)
    await expect(handlers.get('workLog.postRunSource')!({ requestKey: 'post-x' }))
      .resolves.toEqual({ state: 'available', source: null })
  })

  it('端口没注入：unavailable（读不到 ≠ 没有记录）', async () => {
    const { handlers, register } = registrar()
    registerWorkLogIpc(register as never, workLog as never)
    await expect(handlers.get('workLog.postRunSource')!({ requestKey: 'post-1' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'post-run-source-unavailable' })
  })

  it('请求缺 requestKey：rejected，不替调用方猜', async () => {
    const { handlers, register } = registrar()
    registerWorkLogIpc(register as never, workLog as never, undefined, () => null)
    await expect(handlers.get('workLog.postRunSource')!({}))
      .resolves.toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
  })

  it('读口抛错：unavailable + 原因码（不把异常当空记录）', async () => {
    const { handlers, register } = registrar()
    registerWorkLogIpc(register as never, workLog as never, undefined, () => { throw new Error('boom') })
    await expect(handlers.get('workLog.postRunSource')!({ requestKey: 'post-1' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'post-run-source-unreadable' })
  })
})
