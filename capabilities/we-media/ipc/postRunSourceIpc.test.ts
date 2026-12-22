import { describe, expect, it, vi } from 'vitest'

import { POST_RUN_SOURCE_IPC_METHODS } from '@capabilities/we-media'
import { registerPostRunSourceIpc } from './postRunSourceIpc'

/**
 * 发帖记录 IPC（2026-12-12）：殿抽屉要的正文／留痕／投递尝试走只读读口。
 *
 * 抓两件：
 * - 端口没注入回 `unavailable`（「读不到」），**不是** `source: null`（「没有记录」）；
 * - 帖子库里确实没有这一单 → `available + source: null`。
 * 方法是否登记进产品 serviceRoutes 由产品侧用例守（能力包不认识产品清单）。
 */
function registrar() {
  const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
  const register = vi.fn((productId: string, method: string, handler: (payload?: unknown) => Promise<unknown>) => {
    expect(productId).toBe('product-id')
    handlers.set(method, handler)
  })
  return { handlers, register }
}

describe('发帖记录 IPC', () => {
  it('方法名常量唯一且是只读读口', () => {
    expect(POST_RUN_SOURCE_IPC_METHODS.postRunSource).toBe('intelligence.postRunSource')
  })

  it('有记录：available + source 原样带回', async () => {
    const { handlers, register } = registrar()
    const source = { post: { postId: 'post-1' }, traces: {}, attempts: [] }
    registerPostRunSourceIpc('product-id', register as never, () => source as never)
    const handler = handlers.get('intelligence.postRunSource')!
    await expect(handler({ requestKey: 'post-1' })).resolves.toEqual({ state: 'available', source })
  })

  it('帖子库里没有这一单：available + source null（不是 unavailable）', async () => {
    const { handlers, register } = registrar()
    registerPostRunSourceIpc('product-id', register as never, () => null)
    await expect(handlers.get('intelligence.postRunSource')!({ requestKey: 'post-x' }))
      .resolves.toEqual({ state: 'available', source: null })
  })

  it('端口没注入：unavailable（读不到 ≠ 没有记录）', async () => {
    const { handlers, register } = registrar()
    registerPostRunSourceIpc('product-id', register as never)
    await expect(handlers.get('intelligence.postRunSource')!({ requestKey: 'post-1' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'post-run-source-unavailable' })
  })

  it('请求缺 requestKey：rejected，不替调用方猜', async () => {
    const { handlers, register } = registrar()
    registerPostRunSourceIpc('product-id', register as never, () => null)
    await expect(handlers.get('intelligence.postRunSource')!({}))
      .resolves.toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
  })

  it('读口抛错：unavailable + 原因码（不把异常当空记录）', async () => {
    const { handlers, register } = registrar()
    registerPostRunSourceIpc('product-id', register as never, () => { throw new Error('boom') })
    await expect(handlers.get('intelligence.postRunSource')!({ requestKey: 'post-1' }))
      .resolves.toEqual({ state: 'unavailable', reasonCode: 'post-run-source-unreadable' })
  })
})
