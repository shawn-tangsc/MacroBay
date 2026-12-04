import { afterEach, describe, expect, it, vi } from 'vitest'

import { IntelligenceSourcesClientError, intelligenceSourcesClient } from './intelligenceSourcesClient'

/**
 * 平台在「运行时不可用」时 **resolve** 一个 `{ ok:false, error:{ code:'platform-unavailable' } }`
 * （`platform/desktop/main/productIpcInvoker.ts`：有意 resolve，避免 Electron 打未处理 rejection）。
 *
 * 它是真值、却没有任何方法的返回值形状。当值用，就是把「读不到」当成「读到了」——
 * 白屏就是 `for (const group of view.groups)` 撞在这个信封上。传输口必须把它还原成失败。
 */
function bridgeResolving(result: unknown) {
  vi.stubGlobal('window', {
    platform: { products: { invoke: vi.fn(async () => result) } }
  })
}

afterEach(() => { vi.unstubAllGlobals() })

describe('intelligenceSourcesClient platform-unavailable envelope', () => {
  it('rejects instead of handing the envelope to the caller as a value', async () => {
    bridgeResolving({ ok: false, error: { code: 'platform-unavailable' } })
    await expect(intelligenceSourcesClient.getAgentView('crypto')).rejects.toBeInstanceOf(IntelligenceSourcesClientError)
    await expect(intelligenceSourcesClient.getAgentView('crypto')).rejects.toMatchObject({ code: 'platform-unavailable' })
  })

  it('keeps a real answer untouched, including an honest empty list', async () => {
    bridgeResolving({ groups: [], counts: { groups: 0, sources: 0, enabled: 0 } })
    await expect(intelligenceSourcesClient.getAgentView('crypto')).resolves.toMatchObject({ groups: [] })
  })

  it('does not treat an ordinary undefined answer as a platform failure', async () => {
    bridgeResolving(undefined)
    await expect(intelligenceSourcesClient.getAgentView('crypto')).resolves.toBeUndefined()
  })

  it('wraps a transport rejection once, without a second request-failed layer', async () => {
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => { throw new Error('boom') } ) } } })
    const error = await intelligenceSourcesClient.getAgentView('crypto').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(IntelligenceSourcesClientError)
    expect((error as IntelligenceSourcesClientError).code).toBe('request-failed')
    expect((error as Error).message).toBe('boom')
  })
})
