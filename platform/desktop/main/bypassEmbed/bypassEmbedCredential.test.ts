import { describe, expect, it } from 'vitest'

import {
  DEEPSEEK_API_KEY_ENV,
  createBypassEmbedCredentialSource
} from './bypassEmbedCredential'

/**
 * 凭据来源的三条边界：
 *  - 只认 **DeepSeek 官方**那条路由（`DEEPSEEK_API_KEY` 是它的名字，别家的 key 不冒充）；
 *  - 要求启用 + key 可用；
 *  - 拿不到就 null —— 调用方据此**不启动**子进程，页面永远不会先露出它的登录页。
 */
const available = { id: 'deepseek', enabled: true, apiKeyAvailability: 'available' as const }

describe('旁路凭据来源', () => {
  it('DeepSeek 可用 → 只交一个环境变量', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [available] }),
      revealApiKey: async () => 'sk-live-key'
    })
    await expect(source.resolve()).resolves.toEqual({ [DEEPSEEK_API_KEY_ENV]: 'sk-live-key' })
  })

  it('配的是别家供应商 → 不冒充，返回 null', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({
        providers: [{ id: 'some-gateway', enabled: true, apiKeyAvailability: 'available' }]
      }),
      revealApiKey: async () => 'sk-other-vendor'
    })
    await expect(source.resolve()).resolves.toBeNull()
  })

  it.each([
    [{ ...available, enabled: false }],
    [{ ...available, apiKeyAvailability: 'unavailable' as const }],
    [{ ...available, apiKeyAvailability: undefined }]
  ])('未启用 / key 不可用 → null（%j）', async (provider) => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [provider] }),
      revealApiKey: async () => 'sk-live-key'
    })
    await expect(source.resolve()).resolves.toBeNull()
  })

  it('reveal 抛错或给空串 → null，不把异常往上抛', async () => {
    const throwing = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [available] }),
      revealApiKey: async () => {
        throw new Error('vault-locked')
      }
    })
    await expect(throwing.resolve()).resolves.toBeNull()

    const empty = createBypassEmbedCredentialSource({
      getProviderState: async () => ({ providers: [available] }),
      revealApiKey: async () => '   '
    })
    await expect(empty.resolve()).resolves.toBeNull()
  })

  it('读设置失败 → null（宁可不启动，也不带着空凭据起）', async () => {
    const source = createBypassEmbedCredentialSource({
      getProviderState: async () => {
        throw new Error('settings-unreadable')
      },
      revealApiKey: async () => 'sk-live-key'
    })
    await expect(source.resolve()).resolves.toBeNull()
  })
})
