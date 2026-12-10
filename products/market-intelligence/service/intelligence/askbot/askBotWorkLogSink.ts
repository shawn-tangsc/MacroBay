import { agentRoles } from '../../../contracts/agentRoles'
import { zodiacActorKeys, type WorkLogActorDeclaration, type ZodiacActorKey } from '../../../contracts/workLog'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * `ask_bot` 的**产品侧**记录写入（§13.3）：巳蛇发帖台在自己的调用栈里直接写 `mi_work_log`，
 * 不再经过平台端口（平台→产品的反向边已撤）。
 *
 * 一行一次 ask：`work_key = askbot:<requestKey>`，payload 原样存 `processText` / `deliverable`，
 * **不解析子字段**（从散文里抠「选题判断／传导链」就是拿句式猜结构）。
 *
 * 三条边界：写失败只影响记录、不影响已经投出去的正稿；名字映射不到不猜；同一 requestKey 撞唯一键
 * 视为 DSH 重放，返回 `duplicate`。
 */
export type AskBotRecord = Readonly<{
  kind: 'post' | 'lookup' | 'analysis'
  /** 驳回是「有明确结论的拒绝」：闭集里对应 `refused`（日志五态没有 `rejected` 这个词）。 */
  status?: 'succeeded' | 'refused'
  /** 第二问拿回来的判断过程；没拿到就是 null（不写空串冒充）。 */
  processText: string | null
  /** 第一问回来的正文，原样。 */
  deliverable: string
  botName: string
  requestKey: string
  at: number
}>

export type AskBotRecordOutcome = 'written' | 'duplicate' | 'unmapped' | 'disabled'

export function writeAskBotWorkLog(workLog: Pick<WorkLogStore, 'appendWorkLog'>, entry: AskBotRecord): AskBotRecordOutcome {
  const actorKey = actorKeyOfBotName(entry.botName)
  if (actorKey === undefined) {
    console.warn('askbot-record-actor-unmapped', { botName: entry.botName, requestKey: entry.requestKey })
    return 'unmapped'
  }
  const declaration = workLogActorOf(actorKey)
  if (!declaration.enabled) {
    console.warn('askbot-record-actor-disabled', { actorKey, requestKey: entry.requestKey })
    return 'disabled'
  }
  const titleKey = titleKeyOf(declaration)
  if (titleKey === undefined) {
    console.warn('askbot-record-title-missing', { actorKey, requestKey: entry.requestKey })
    return 'unmapped'
  }
  const at = new Date(entry.at).toISOString()
  try {
    workLog.appendWorkLog({
      workKey: `askbot:${entry.requestKey}`,
      revision: 1,
      actorKey,
      eventKind: 'ai-action',
      status: entry.status ?? (entry.deliverable.trim() === '' ? 'failed' : 'succeeded'),
      occurredAt: at,
      recordedAt: at,
      titleKey,
      detailRef: { requestKey: entry.requestKey },
      payload: {
        kind: entry.kind,
        processText: entry.processText,
        deliverable: entry.deliverable,
        botName: entry.botName,
        requestKey: entry.requestKey,
        at: entry.at
      }
    })
  } catch (error) {
    // 同一 requestKey 是 DSH 重放/重试的正常形状：唯一键撞上就是「已经记过」。
    if (String(error).includes('UNIQUE constraint failed')) return 'duplicate'
    throw error
  }
  return 'written'
}

/** 当前角色名（署名用）：去掉「 · 时刻」这类改名后缀，只留角色名本身。 */
export function currentRoleNameOf(botName: string): string {
  return botName.trim().split(' · ')[0]?.trim() ?? botName.trim()
}

/** 目标 bot 名 → 生肖：先按角色表全名，再按「 · 」前的那一段（改名副本里常见）。 */
export function actorKeyOfBotName(botName: string): ZodiacActorKey | undefined {
  const trimmed = botName.trim()
  const exact = agentRoles.find((role) => role.title === trimmed)
  if (exact !== undefined) return asZodiacActorKey(exact.agentId)
  const base = trimmed.split(' · ')[0]?.trim()
  if (base === undefined || base === '') return undefined
  const byBase = agentRoles.find((role) => role.title.split(' · ')[0]?.trim() === base)
  return asZodiacActorKey(byBase?.agentId)
}

function asZodiacActorKey(agentId: string | undefined): ZodiacActorKey | undefined {
  // 角色表的 agentId 就是这 12 个键；查一次闭集而不是直接断言，写错一个字母在这里就停。
  return agentId !== undefined && (zodiacActorKeys as readonly string[]).includes(agentId) ? agentId as ZodiacActorKey : undefined
}

function titleKeyOf(declaration: WorkLogActorDeclaration): string | undefined {
  return declaration.titleKeys.find((key) => key.endsWith('.aiAction'))
}
