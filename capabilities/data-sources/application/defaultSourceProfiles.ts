import type { IntelligenceSourceProfile } from '../schema/intelligenceSource'
import { sourceCatalogReaderFromRegistries, type SourceCatalogReader } from './sourceRegistryPorts'
import { createDefaultSourceProfile } from './sourceRuntimeConfig'

export type DefaultProfileStore = Readonly<{
  getProfile: (sourceId: string) => Promise<IntelligenceSourceProfile | undefined>
  saveProfile: (input: { sourceId: string; enabled: boolean }) => Promise<unknown>
}>

/**
 * 启动时把「默认开」的源真正落成一条 profile（用户 2026-11-26：免费源要初始化就能用）。
 *
 * 只有默认值是不够的：运行时启动时恢复的是**已保存的 profile**，没存过的源既不排期也不采集，
 * 界面上却按默认 profile 画成「开着」——新装的读者看到的是开关开着、一条都采集不到。
 *
 * 三条边界：
 * - 只补「没存过」的源。读者自己关掉的源有一条 `enabled: false` 的 profile，这里一个字都不动。
 * - 判据只来自 `createDefaultSourceProfile`（= `isDefaultEnabledDefinition`：免钥匙 + 已就绪 +
 *   不是维护备用），不在这里另造清单；以后加源不在两处各写一遍。
 * - 写库走 profile store 的正常保存路径，所以「没就绪的源不许启用」那条闸仍然生效。
 */
export async function materializeDefaultSourceProfiles(
  store: DefaultProfileStore,
  catalog: SourceCatalogReader = sourceCatalogReaderFromRegistries()
): Promise<readonly string[]> {
  const created: string[] = []
  for (const definition of catalog.list()) {
    if (definition.visibility === 'hidden') continue
    try {
      if ((await store.getProfile(definition.sourceId)) !== undefined) continue
      if (!createDefaultSourceProfile(definition).enabled) continue
      await store.saveProfile({ sourceId: definition.sourceId, enabled: true })
      created.push(definition.sourceId)
    } catch {
      // 一个源写不进去不能拖住其它源，更不能挡住后面的启动恢复。
    }
  }
  return created
}