/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路子进程的模型凭据来源：**从观潮自己的模型设置里取**，通过子进程 `env` 交过去。
 *
 * 为什么能这么做（出处）：DSH 的凭据提供方 `@deepseek-ai/dsh-credentials-local` 的 README 原文写着
 * 查找优先级是 `stored file > launch environment > project .env > harness-home .env`——**启动环境本身就是
 * 一等凭据来源**，它的 base 组合注释也写着「a DEEPSEEK_API_KEY alone serves both without a sign-in」。
 * 所以我们不需要碰它的存储、也不需要它登录。
 *
 * 三条自我约束：
 *  - 只认 DeepSeek 官方那条路由（`DEEPSEEK_API_KEY` 是它的名字）；配的是别家就不注入，宁可让页面说
 *    「先在模型设置里配一个」，也不拿别家的 key 去冒充；
 *  - key 只在内存里过一手就进 `env`：不写日志、不落盘、不进任何返回值；
 *  - 拿不到就返回 null，由调用方**直接不启动子进程**——这样永远不会先弹出它的登录页。
 */

export type BypassEmbedProviderSummary = {
  id: string
  enabled: boolean
  apiKeyAvailability?: 'unverified' | 'available' | 'unavailable' | undefined
}

export type BypassEmbedCredentialSource = {
  /** 解析要注入的环境变量；拿不到返回 null（调用方据此拒绝启动，而不是带着空凭据起）。 */
  resolve: () => Promise<Readonly<Record<string, string>> | null>
}

/** DSH 认的那一个变量名（模型与联网搜索共用同一把 key）。 */
export const DEEPSEEK_API_KEY_ENV = 'DEEPSEEK_API_KEY'

/** DeepSeek 官方预设的 providerId；只认它，别的路由不冒充。 */
export const DEEPSEEK_PROVIDER_ID = 'deepseek'

export function isDeepSeekProviderId(providerId: string): boolean {
  return providerId === DEEPSEEK_PROVIDER_ID
}

export function createBypassEmbedCredentialSource(input: {
  getProviderState: () => Promise<{ providers: readonly BypassEmbedProviderSummary[] }>
  revealApiKey: (providerId: string) => Promise<string | null>
}): BypassEmbedCredentialSource {
  return {
    async resolve() {
      let providers: readonly BypassEmbedProviderSummary[]
      try {
        providers = (await input.getProviderState()).providers
      } catch {
        return null
      }
      const provider = providers.find(
        (candidate) =>
          isDeepSeekProviderId(candidate.id) && candidate.enabled && candidate.apiKeyAvailability === 'available'
      )
      if (provider === undefined) return null
      let apiKey: string | null
      try {
        apiKey = await input.revealApiKey(provider.id)
      } catch {
        return null
      }
      const trimmed = apiKey?.trim() ?? ''
      if (trimmed.length === 0) return null
      return { [DEEPSEEK_API_KEY_ENV]: trimmed }
    }
  }
}
