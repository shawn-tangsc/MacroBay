import { describe, expect, it } from 'vitest'

import {
  DEEPSEEK_API_KEY_ENV,
  createBypassEmbedCredentialSource
} from './bypassEmbedCredential.ts'

/**
 * 2026-12-05 线上事故的回归点：`apiKeyAvailability` 在**本进程还没读过 key** 时是 `unverified`，
 * 只有运行期真的读一次才变 `available`。所以「要求 available」等于「要求它先被用过一次」——
 * 重启后必然误判成没有凭据。这里把三种可用状态都钉住。
 */

const provider = (over: Partial<{ id: string; enabled: boolean; apiKeyAvailability: 'unverified' | 'available' | 'unavailable' }> = {}) => ({
  id: 'deepseek',
  enabled: true,
  apiKeyAvailability: 'unverified' as const,
  ...over
})

describe('旁路凭据：可用判定不能依赖「已经被用过一次」', () => {
  it('unverified（启动装载后的正常状态）→ 直接读 vault，可用', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [provider()] }),
      revealApiKey: async () => 'key-material'
    })
    await expect(source.resolve()).resolves.toEqual({ ok: true, env: { [DEEPSEEK_API_KEY_ENV]: 'key-material' } })
  })

  it('available（运行期读过一次之后）→ 同样可用', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [provider({ apiKeyAvailability: 'available' })] }),
      revealApiKey: async () => 'key-material'
    })
    await expect(source.resolve()).resolves.toMatchObject({ ok: true })
  })

  it('unavailable 只是上一次读取失败的缓存 → 这次仍去读，读到就算可用', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [provider({ apiKeyAvailability: 'unavailable' })] }),
      revealApiKey: async () => 'key-material'
    })
    await expect(source.resolve()).resolves.toMatchObject({ ok: true })
  })
})

describe('旁路凭据：失败要带现场（不含密钥材料）', () => {
  it('没配 DeepSeek → no-provider，快照里有别的供应商的启用与可用状态', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({
        providers: [{ id: 'other-gateway', enabled: true, apiKeyAvailability: 'available' }]
      }),
      revealApiKey: async () => 'not-used'
    })
    const result = await source.resolve()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.snapshot.kind).toBe('no-provider')
    expect(result.snapshot.providers).toEqual([{ id: 'other-gateway', enabled: true, availability: 'available' }])
    expect(JSON.stringify(result.snapshot)).not.toContain('not-used')
  })

  it('配了但没启用 → disabled', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [provider({ enabled: false })] }),
      revealApiKey: async () => 'key-material'
    })
    const result = await source.resolve()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.snapshot.kind).toBe('disabled')
  })

  it('vault 读失败 → key-unreadable + 原始信息（不吞）', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [provider()] }),
      revealApiKey: async () => {
        throw new Error('vault-locked')
      }
    })
    const result = await source.resolve()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.snapshot.kind).toBe('key-unreadable')
    expect(result.snapshot.detail).toContain('vault-locked')
    expect(result.snapshot.providers[0]).toEqual({ id: 'deepseek', enabled: true, availability: 'unverified' })
  })

  it('读到空串 → key-unreadable', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [provider()] }),
      revealApiKey: async () => '   '
    })
    const result = await source.resolve()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.snapshot.kind).toBe('key-unreadable')
  })

  it('状态读取本身抛错 → state-error + 原因', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => {
        throw new Error('store-not-ready')
      },
      revealApiKey: async () => 'key-material'
    })
    const result = await source.resolve()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.snapshot.kind).toBe('state-error')
    expect(result.snapshot.detail).toContain('store-not-ready')
  })
})
