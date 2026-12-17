import { sourceCatalogReaderFromRegistries, type SourceCatalogReader } from './sourceRegistryPorts'

/**
 * 来源 id → 读者能读的名字（**按语言取**，2026-12-11）。
 *
 * 放在单独一个文件的原因：`sourceCatalog.ts` 是登记在案的基线文件（只能变小），
 * 而这是一条新的读取规则——它不属于“目录”本身。
 *
 * 规则只三条：中文界面且条目有 `displayNameZh` → 用它；否则 `displayName`；
 * 名字为空或源未登记 → `undefined`——**绝不回落成内部 id**（内部 slug 不上屏）。
 * 中文短名只在注册表条目里定义一处，推送与读取处都调这一份。
 */
export function sourceDisplayNameFor(
  sourceId: string | undefined,
  language: 'zh-CN' | 'en-US',
  catalog: SourceCatalogReader = sourceCatalogReaderFromRegistries()
): string | undefined {
  if (sourceId === undefined) return undefined
  const definition = catalog.get(sourceId)
  if (definition === undefined) return undefined
  const localized = language === 'zh-CN' ? definition.displayNameZh?.trim() : undefined
  if (localized !== undefined && localized.length > 0) return localized
  const fallback = definition.displayName?.trim() ?? ''
  return fallback.length === 0 ? undefined : fallback
}
