import type { ProviderState } from './modelProviderTypes'
import type { ProviderStorage } from './providerStore'

/**
 * 「改了模型就不该重启」（用户 2026-12-11）的判定与观测，从 `providerStore.ts` 抽出来：
 * store 只管生命周期与 mutation 队列，这里只管两件小事——
 *
 * 1. **外部写入的判定**：存储层给出 revision，变了就说明库被别人（手改库、另一个连接）改过，
 *    内存那份作废、下一次读取重读。存储没有 revision 能力时返回 `undefined`，判定不了就不判，
 *    保持「只认本进程写入」的旧行为，**不会因为判定不了而反复重读**。
 * 2. **保存后的那一行日志**：形状固定，只有 providerId / host / enabled / baseChanged / keyChanged。
 *    「密钥不落日志」由这个形状保证——没有位置可以放密钥，不靠写的人记得别贴。
 */
export type ProviderStoreLog = (
  event: string,
  fields?: Readonly<Record<string, unknown>>
) => void

export type ProviderStoreOptions = {
  log?: ProviderStoreLog
}

export type ProviderSaveChange = {
  providerId: string
  host?: string
  enabled: boolean
  baseChanged: boolean
  keyChanged: boolean
}

export async function readStorageRevision(storage: ProviderStorage | undefined): Promise<string | undefined> {
  if (storage?.revision === undefined) return undefined
  try {
    return await storage.revision()
  } catch {
    // 判定失败 ⇒ 当作「没变」：宁可晚一次刷新，也不能因为存储抖动把内存清空。
    return undefined
  }
}

/** 从 baseUrl 取 host（日志里只出现 host，不出完整地址时的协议/路径细节）。 */
export function hostOfBaseUrl(baseUrl: string | undefined): string | undefined {
  const trimmed = baseUrl?.trim() ?? ''
  if (trimmed.length === 0) return undefined
  try {
    return new URL(trimmed).host
  } catch {
    return undefined
  }
}

/** 这次保存**真的变了**哪些供应商；没变的返回空数组（不产生无意义日志）。 */
export function providerSaveChanges(
  previous: ProviderState | null,
  next: ProviderState
): ProviderSaveChange[] {
  const before = new Map((previous?.providers ?? []).map((provider) => [provider.id, provider]))
  return next.providers.flatMap((provider) => {
    const existing = before.get(provider.id)
    const baseChanged = existing !== undefined && existing.baseUrl !== provider.baseUrl
    const enabledChanged = existing !== undefined && existing.enabled !== provider.enabled
    const keyChanged = existing !== undefined && existing.apiKeyRef !== provider.apiKeyRef
    if (existing !== undefined && !baseChanged && !enabledChanged && !keyChanged) return []
    const host = hostOfBaseUrl(provider.baseUrl)
    return [{
      providerId: provider.id,
      ...(host === undefined ? {} : { host }),
      enabled: provider.enabled,
      baseChanged,
      keyChanged
    }]
  })
}

/** 保存后那一行：只在真有变化时写，且只写上面那个形状。 */
export function logProviderSave(
  log: ProviderStoreLog | undefined,
  previous: ProviderState | null,
  next: ProviderState
): void {
  if (log === undefined) return
  const providers = providerSaveChanges(previous, next)
  if (providers.length === 0) return
  log('provider.store.save', { providers })
}
