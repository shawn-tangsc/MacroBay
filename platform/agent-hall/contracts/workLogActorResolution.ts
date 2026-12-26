import { capabilityWorkLogActorOf } from './capabilityWorkLogActors'
import type { AnalysisRunFacts } from '../../ai/analysis-run/store/workLogRunFacts'

/** 新分析运行没有可解析作者时的显示哨兵（不进名册，只用于展示层「未知角色」）。 */
export const WORK_LOG_UNKNOWN_ACTOR_KEY = 'unknown'
/** 未知作者的显示标题：只用中性动作词，不借触发方的角色标题。 */
export const WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.action.monkey'

export type WorkLogAnalysisRunAuthor = Readonly<{ actorKey: string; titleKey: string }>

/**
 * 「谁」与「哪一类的标题键」的推导机制（B3-3）：平台只认注册进来的端口，
 * 不认识具体产品角色表或触发键规则；触发键 → 角色 → actorId 的映射由产品装配注入。
 */
export type WorkLogActorResolverPort = Readonly<{
  actorOfRoleKey: (roleKey: string | undefined) => string | undefined
  actorForTrigger: (triggerKey: string, moduleId?: string | null) => string | undefined
  /**
   * 分析运行的实际作者：对象＝实际作者；null＝新闻运行但作者无法解析（显示未知角色，不回落触发方）；
   * undefined＝非分析/不接管（回落既有触发键 actor）。
   */
  actorForAnalysisRun?: (facts: AnalysisRunFacts) => WorkLogAnalysisRunAuthor | null | undefined
}>

let resolver: WorkLogActorResolverPort | undefined

export function registerWorkLogActorResolver(next: WorkLogActorResolverPort): void {
  resolver = Object.freeze({ ...next })
}

/** 角色键 → 契约里的 agentId；未注册或解不出时返回 undefined，不回落。 */
export function workLogActorOfRoleKey(roleKey: string | undefined): string | undefined {
  return resolver?.actorOfRoleKey(roleKey)
}

/** 一次运行归哪个角色。解不出来就是解不出来，不回落。 */
export function workLogActorForTrigger(triggerKey: string, moduleId?: string | null): string | undefined {
  return resolver?.actorForTrigger(triggerKey, moduleId)
}

/** 一次分析运行归哪位实际作者；未注册/非分析不接管返回 undefined，作者缺失返回 null。 */
export function workLogActorForAnalysisRun(facts: AnalysisRunFacts): WorkLogAnalysisRunAuthor | null | undefined {
  return resolver?.actorForAnalysisRun?.(facts)
}

/** 仅供测试：清掉装配期注册的解析器（模块级状态，用例之间不互相污染）。 */
export function resetWorkLogActorResolverForTests(): void {
  resolver = undefined
}

/**
 * 这只登记过的那一类行标题键（每类一个，见各能力包的 `workLogActorDeclaration.ts`）。
 * 后缀由调用方给（`.ruleTrigger` / `.aiAction` / `.webBackfill` / `.calendarBroadcast`），
 * 这里不拼句子：标题句子在文案表，库里只存键与参数。
 */
export function titleKeyOf(actorKey: string, suffix: string): string | undefined {
  return capabilityWorkLogActorOf(actorKey).titleKeys.find((key) => key.endsWith(suffix))
}
