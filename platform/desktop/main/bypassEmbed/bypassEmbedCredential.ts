/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路子进程的模型凭据来源：从观潮自己的模型设置里取，经子进程 `env` 交过去。
 *
 * ## 判定口径（2026-12-05 线上事故修正）
 *
 * `providerStore` 里 `apiKeyAvailability` 的来源（platform/ai/providers/providerStore.ts）：
 *  - 启动装载时只做「vault 里有没有这条密文」的存在性检查 → 有就是 `unverified`；
 *  - 只有**运行期真的读过一次 key**（resolveRuntimeProvider）之后才会变成 `available`。
 *
 * 所以「要求 === 'available'」等于要求「这个 provider 在本进程里已经被用过一次」——
 * 重启后没人用过，它一直是 `unverified`，于是旁路判定「没有凭据」。线上那次
 * `model-credential-missing` 就是这么来的，与 key 是否存在无关（库里 enabled=1、密文在）。
 *
 * 正确判据：**启用了、且有 key 引用**，然后直接去读 vault：
 *  - 读出来非空 → 可用（这次读取本身会把它推进到 available）；
 *  - 读不出来 → `key-unreadable`，把 vault 的原始信息带上，不吞。
 *
 * 三条自我约束不变：只认 DeepSeek 官方那条路由；key 只在内存里过一手就进 env，
 * 不写日志、不落盘、不进任何返回值；失败时把当时看到的供应商清单交回去（不含 key 与 preview）。
 */

export type BypassEmbedProviderSummary = {
  id: string
  enabled: boolean
  apiKeyAvailability?: 'unverified' | 'available' | 'unavailable' | undefined
}

/** 失败时交给调用方记日志的现场（不含任何密钥材料）。 */
export type BypassEmbedCredentialSnapshot = {
  kind: 'no-provider' | 'disabled' | 'key-unreadable' | 'state-error'
  providers: Array<{ id: string; enabled: boolean; availability: string }>
  /** vault 读失败时的原始信息（可能含路径/原因，但不含密钥材料）。 */
  detail?: string
}

export type BypassEmbedCredentialResult =
  | { ok: true; env: Readonly<Record<string, string>> }
  | { ok: false; snapshot: BypassEmbedCredentialSnapshot }

export type BypassEmbedCredentialSource = {
  /** 解析要注入的环境变量；失败给出**现场**（调用方据此留具名日志）。 */
  resolve: () => Promise<BypassEmbedCredentialResult>
}

/** DSH 认的那一个变量名（模型与联网搜索共用同一把 key）。 */
export const DEEPSEEK_API_KEY_ENV = 'DEEPSEEK_API_KEY'

/** DeepSeek 官方预设的 providerId；只认它，别的路由不冒充。 */
export const DEEPSEEK_PROVIDER_ID = 'deepseek'

export function isDeepSeekProviderId(providerId: string): boolean {
  return providerId === DEEPSEEK_PROVIDER_ID
}

const toSnapshotProviders = (providers: readonly BypassEmbedProviderSummary[]) =>
  providers.map((provider) => ({
    id: provider.id,
    enabled: provider.enabled,
    availability: provider.apiKeyAvailability ?? 'absent'
  }))

export function createBypassEmbedCredentialSource(input: {
  getProviderState: () => Promise<{ providers: readonly BypassEmbedProviderSummary[] }>
  revealApiKey: (providerId: string) => Promise<string | null>
}): BypassEmbedCredentialSource {
  return {
    async resolve() {
      let providers: readonly BypassEmbedProviderSummary[]
      try {
        providers = (await input.getProviderState()).providers
      } catch (error) {
        return {
          ok: false,
          snapshot: {
            kind: 'state-error',
            providers: [],
            detail: error instanceof Error ? error.message : String(error)
          }
        }
      }
      const snapshotProviders = toSnapshotProviders(providers)
      const candidate = providers.find((provider) => isDeepSeekProviderId(provider.id))
      if (candidate === undefined) {
        return { ok: false, snapshot: { kind: 'no-provider', providers: snapshotProviders } }
      }
      if (!candidate.enabled) {
        return { ok: false, snapshot: { kind: 'disabled', providers: snapshotProviders } }
      }
      // `unverified` 是正常状态（vault 里有密文、本进程还没读过）：直接去读。
      // `unavailable` 也试一次——它可能是上一次读失败留下的缓存，真正答案以这次为准。
      let apiKey: string | null
      try {
        apiKey = await input.revealApiKey(candidate.id)
      } catch (error) {
        return {
          ok: false,
          snapshot: {
            kind: 'key-unreadable',
            providers: snapshotProviders,
            detail: error instanceof Error ? error.message : String(error)
          }
        }
      }
      const trimmed = apiKey?.trim() ?? ''
      if (trimmed.length === 0) {
        return { ok: false, snapshot: { kind: 'key-unreadable', providers: snapshotProviders } }
      }
      return { ok: true, env: { [DEEPSEEK_API_KEY_ENV]: trimmed } }
    }
  }
}
