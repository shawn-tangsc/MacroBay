import { capabilityWorkLogActorOf } from './capabilityWorkLogActors'

/**
 * 「谁」与「哪一类的标题键」的推导机制（B3-3）：平台只认注册进来的端口，
 * 不认识具体产品角色表或触发键规则；触发键 → 生肖 → actorId 的映射由产品装配注入。
 */
export type WorkLogActorResolverPort = Readonly<{
  actorOfZodiacKey: (zodiacKey: string | undefined) => string | undefined
  actorForTrigger: (triggerKey: string, moduleId?: string | null) => string | undefined
}>

let resolver: WorkLogActorResolverPort | undefined

export function registerWorkLogActorResolver(next: WorkLogActorResolverPort): void {
  resolver = Object.freeze({ ...next })
}

/** 生肖键 → 契约里的 agentId；未注册或解不出时返回 undefined，不回落。 */
export function workLogActorOfZodiacKey(zodiacKey: string | undefined): string | undefined {
  return resolver?.actorOfZodiacKey(zodiacKey)
}

/** 一次运行归哪只生肖。解不出来就是解不出来，不回落。 */
export function workLogActorForTrigger(triggerKey: string, moduleId?: string | null): string | undefined {
  return resolver?.actorForTrigger(triggerKey, moduleId)
}

/**
 * 这只登记过的那一类行标题键（每类一个，见各能力包的 `workLogActorDeclaration.ts`）。
 * 后缀由调用方给（`.ruleTrigger` / `.aiAction` / `.webBackfill` / `.calendarBroadcast`），
 * 这里不拼句子：标题句子在文案表，库里只存键与参数。
 */
export function titleKeyOf(actorKey: string, suffix: string): string | undefined {
  return capabilityWorkLogActorOf(actorKey).titleKeys.find((key) => key.endsWith(suffix))
}
