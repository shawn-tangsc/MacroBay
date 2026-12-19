import { agentRoles } from '../../../contracts/agentRoleCatalog'
import { dshAnalysisRoleForTrigger } from '../../../contracts/analysisDshRoles'
import type { ZodiacActorKey } from '../../../contracts/zodiacActorKeys'
import { capabilityWorkLogActorOf } from '@platform/agent-hall/contracts/capabilityWorkLogActors'

/**
 * 「谁」与「哪一类的标题键」的**唯一推导**（写点 §5 第 1 条）：
 * 运行行的生肖由既有唯一映射算出来——`dshAnalysisRoleForTrigger` 解出 `zodiacKey`，
 * 再经 `agentRoles` 对到 `agentId`。不新建「模块→生肖」第二张表；推不出来的运行不写日志
 * （宁可少一行，也不拿别的生肖顶上去署名）。
 *
 * 从 `workLogWritePoints.ts` 抽出来放在这里：那张文件已到体积门禁，而这两个问题
 * 本来就不属于任何一个写点。
 */

/** 生肖键 → 契约里的 `agentId`；映射只认 `agentRoles` 一处。 */
export function workLogActorOfZodiacKey(zodiacKey: string | undefined): ZodiacActorKey | undefined {
  if (zodiacKey === undefined) return undefined
  const role = agentRoles.find((candidate) => candidate.zodiacKey === zodiacKey)
  if (role === undefined) return undefined
  const actorKey = role.agentId
  return actorKey.startsWith('zodiac-') ? actorKey as ZodiacActorKey : undefined
}

/** 一次运行归哪只生肖。解不出来就是解不出来，不回落。 */
export function workLogActorForTrigger(triggerKey: string, moduleId?: string | null): ZodiacActorKey | undefined {
  return workLogActorOfZodiacKey(dshAnalysisRoleForTrigger(triggerKey, moduleId)?.zodiacKey)
}

/**
 * 这只登记过的那一类行标题键（每类一个，见各能力包的 `workLogActorDeclaration.ts`）。
 * 后缀由调用方给（`.ruleTrigger` / `.aiAction` / `.webBackfill` / `.calendarBroadcast`），
 * 这里不拼句子：标题句子在文案表，库里只存键与参数。
 */
export function titleKeyOf(actorKey: ZodiacActorKey, suffix: string): string | undefined {
  return capabilityWorkLogActorOf(actorKey).titleKeys.find((key) => key.endsWith(suffix))
}
