/**
 * DeepSeek 模型凭据激活判定（唯一实现）。
 *
 * 判据：模型设置里 DeepSeek 提供方存在、启用，且 vault 里能读出非空 key。
 * `apiKeyAvailability === 'unverified'` 是正常状态（密文在、本进程还没读过），必须去读 vault；
 * `unavailable` 只是上一次读取失败的缓存，仍以这次实际读取为准。
 */

export const DEEPSEEK_PROVIDER_ID = 'deepseek'

export type DeepSeekProviderSummary = Readonly<{
  id: string
  enabled: boolean
  apiKeyAvailability?: 'unverified' | 'available' | 'unavailable' | undefined
}>

export type DeepSeekActivationInactiveReason = 'no-provider' | 'disabled' | 'key-unreadable' | 'state-error'

export type DeepSeekActivationResult =
  | Readonly<{ active: true; apiKey: string }>
  | Readonly<{ active: false; reason: DeepSeekActivationInactiveReason }>

export type DeepSeekActivationDiagnostics = Readonly<{
  providers: readonly DeepSeekProviderSummary[]
  detail?: string
}>

export type ResolveDeepSeekActivationInput = Readonly<{
  getProviderState: () => Promise<{ providers: readonly DeepSeekProviderSummary[] }>
  revealApiKey: (providerId: string) => Promise<string | null>
  /** 失败时的现场（不含 key）；DSH 旁路用它记快照，其它调用方可不传。 */
  onDiagnostic?: (diagnostics: DeepSeekActivationDiagnostics) => void
}>

export function isDeepSeekProviderId(providerId: string): boolean {
  return providerId === DEEPSEEK_PROVIDER_ID
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function resolveDeepSeekActivation(
  input: ResolveDeepSeekActivationInput
): Promise<DeepSeekActivationResult> {
  let providers: readonly DeepSeekProviderSummary[]
  try {
    providers = (await input.getProviderState()).providers
  } catch (error) {
    input.onDiagnostic?.({ providers: [], detail: messageOf(error) })
    return { active: false, reason: 'state-error' }
  }

  const candidate = providers.find((provider) => isDeepSeekProviderId(provider.id))
  if (candidate === undefined) {
    input.onDiagnostic?.({ providers })
    return { active: false, reason: 'no-provider' }
  }
  if (!candidate.enabled) {
    input.onDiagnostic?.({ providers })
    return { active: false, reason: 'disabled' }
  }

  let apiKey: string | null
  try {
    apiKey = await input.revealApiKey(candidate.id)
  } catch (error) {
    input.onDiagnostic?.({ providers, detail: messageOf(error) })
    return { active: false, reason: 'key-unreadable' }
  }
  const trimmed = apiKey?.trim() ?? ''
  if (trimmed.length === 0) {
    input.onDiagnostic?.({ providers })
    return { active: false, reason: 'key-unreadable' }
  }
  return { active: true, apiKey: trimmed }
}
