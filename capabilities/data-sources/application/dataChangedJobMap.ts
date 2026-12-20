import type { DataChangedTarget } from './intelligenceDataChangedEmitter'
import type { PanelId } from './providerRegistryTypes'

/** 没有面板/来源影响面的显式登记（不是漏登记）。 */
export const EMPTY_DATA_CHANGED_TARGET: DataChangedTarget = Object.freeze({
  panels: Object.freeze([]),
  sources: Object.freeze([])
})

export type DataChangedJobMapDeps = Readonly<{
  /** 精确 handler id → 影响面。空面必须是显式登记，不是漏登记。 */
  byHandlerId: Readonly<Record<string, DataChangedTarget>>
  /** 动态 handler：按前缀认（例如按 feed 派生的作业）。先精确、后前缀。 */
  byHandlerPrefix?: readonly (readonly [prefix: string, target: DataChangedTarget])[]
  /** 采集作业的 handler id：它的影响面按 payload.sourceId 现查注册表。 */
  collectSourceHandlerId?: string
  /** 注册表给的源 → 它供哪些面板（唯一事实，能力层不在这里另写一张映射）。 */
  panelsOfSource?: (sourceId: string) => readonly PanelId[]
}>

function collectTarget(
  payload: unknown,
  deps: DataChangedJobMapDeps
): DataChangedTarget {
  const sourceId = typeof payload === 'object' && payload !== null && 'sourceId' in payload
    ? String((payload as { sourceId?: unknown }).sourceId ?? '')
    : ''
  if (sourceId === '') return EMPTY_DATA_CHANGED_TARGET
  const panels = deps.panelsOfSource?.(sourceId) ?? []
  return Object.freeze({ panels: Object.freeze([...panels]), sources: Object.freeze([sourceId]) })
}

/**
 * 作业 → 「这次写入影响哪些面板 / 哪些来源」的解析机制。
 *
 * 作业 id 与面板/来源映射由登记作业的一方经 `DataChangedJobMapDeps` 注入；本模块不内置
 * 任何具体作业或源。未登记的 handler 返回 `undefined`，由调用方抛错（不许静默跳过）。
 */
export function createIntelligenceDataChangedTargetResolver(
  deps: DataChangedJobMapDeps
): (input: Readonly<{ handlerId: string; payload?: unknown }>) => DataChangedTarget | undefined {
  const byPrefix = deps.byHandlerPrefix ?? []
  return (input) => {
    if (deps.collectSourceHandlerId !== undefined && input.handlerId === deps.collectSourceHandlerId) {
      return collectTarget(input.payload, deps)
    }
    const exact = deps.byHandlerId[input.handlerId]
    if (exact !== undefined) return exact
    const prefixed = byPrefix.find(([prefix]) => input.handlerId.startsWith(prefix))
    return prefixed?.[1]
  }
}
