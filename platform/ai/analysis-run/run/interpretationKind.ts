import type { AnalysisKind } from '../contracts/analysisKinds'
import type { EventGroup } from '../contracts/analysisOutput'

/**
 * 一个事件组的手动/信号解读属于哪条线。
 *
 * 平台只认注入的新闻模块 id、新闻组类型与「该组是否已有触发快照」判据；模块闭集与存储读取
 * 都留在能力/产品侧。
 */
export type InterpretationKindPolicy = Readonly<{
  newsModuleId: string
  newsGroupTypes: readonly string[]
  hasTriggerSnapshot: (eventGroupId: string) => boolean
}>

export function interpretationKindForGroup(
  group: Pick<EventGroup, 'id' | 'groupType'>,
  input: Readonly<{ moduleId?: string | null }> | undefined,
  policy: InterpretationKindPolicy
): AnalysisKind {
  if (input?.moduleId !== undefined && input.moduleId !== null) {
    return input.moduleId === policy.newsModuleId ? 'news' : 'market'
  }
  if (policy.newsGroupTypes.includes(group.groupType)) return 'news'
  return policy.hasTriggerSnapshot(group.id) ? 'news' : 'market'
}
