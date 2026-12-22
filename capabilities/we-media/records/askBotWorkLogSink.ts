import { actorDeclarationOf } from '@platform/agent-hall'
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf, type WorkLogActorDeclaration, type WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { appendVersioned } from '@platform/agent-hall/runtime/versionedAppend'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'

/**
 * `ask_bot` 的记录写入（§13.3）：发帖台在自己的调用栈里直接写 `agent_hall_work_log`，
 * 不再经过平台端口（平台→产品的反向边已撤）；写点归 we-media，库机制在平台。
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
  status?: 'running' | 'succeeded' | 'refused' | 'failed'
  /** 第二问拿回来的判断过程；没拿到就是 null（不写空串冒充）。 */
  processText: string | null
  /** 第一问回来的正文，原样。 */
  deliverable: string
  botName: string
  requestKey: string
  at: number
  /** 同一条运行链的版本：开跑写 1、终态写 2（**不原地 UPDATE**——只增不改，殿上按 workKey 折叠只显示一行）。 */
  revision?: number
  /**
   * 殿上那一行的对象（Chief 2026-12-11：`title_params_json` 不许是空 `{}`）：
   * 「关于〈素材标题〉的帖子」，取不到标题就是降级说法。**前缀「写帖 · 」与模板不进库**。
   */
  object: string
  /** 对象是降级来的原因（如缺素材标题）；正常没有这个字段。 */
  objectFallback?: string
  /**
   * 两行摘要：第一行巳蛇自己给的判断（原样存，不从正文截），第二行投递结果（写下即冻结）。
   * 见 `postWorkflowRecord.ts` 的组装规则。
   */
  summary: string
  /** 摘要降级的原因（如回执里没交判断）；正常没有这个字段。 */
  summaryFallback?: string
  /** 殿这一栏：0/1 ＋ 没记上的原因（用户 2026-12-11：这两个状态要显式记，不许靠日志推断）。 */
  boardNotified?: 0 | 1
  boardReason?: string
  /** 阶段附注：accepted／working／final（按「这行是干什么的」定，不按 revision 号）。 */
  step?: 'accepted' | 'working' | 'final'
  /** 本单建过的群名：失败行也进 `detailRef`，殿展开能查到稿在哪个群。 */
  groupName?: string
  /** 手机这一栏：sent／failed／unconfirmed／no-channel／none（没投）。 */
  deliveryStatus?: string
  deliveryChannel?: string
  deliveryAt?: string
}>

export type AskBotRecordOutcome = 'written' | 'duplicate' | 'unmapped' | 'disabled'

export function writeAskBotWorkLog(
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog'> & Partial<Pick<PostWorkLogStorePort, 'detail'>>,
  entry: AskBotRecord
): AskBotRecordOutcome {
  const actorKey = actorKeyOfBotName(entry.botName)
  if (actorKey === undefined) {
    console.warn('askbot-record-actor-unmapped', { botName: entry.botName, requestKey: entry.requestKey })
    return 'unmapped'
  }
  const declaration = actorDeclarationOf(actorKey)
  if (declaration === undefined) throw new Error(`work-log-actor-unknown: ${actorKey}`)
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
  // 同一 requestKey 是 DSH 重放/重试的正常形状：先看这条链有没有行，有就是「已经记过」。
  // （不能靠 UNIQUE 报错来判——版本算法会重读重试，重试成功后就成了新的一版。）
  try {
    const existing = workLog.detail?.(`askbot:${entry.requestKey}`)
    if (existing !== undefined && existing.items.length > 0) return 'duplicate'
  } catch {
    /* 读不到就照常尝试写，让写入口的拒绝门说话 */
  }
  try {
    const row = {
      workKey: `askbot:${entry.requestKey}`,
      revision: entry.revision ?? 1,
      actorKey,
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      status: unifiedWriteStatusOf(entry.status ?? (entry.deliverable.trim() === '' ? 'failed' : 'succeeded')),
      occurredAt: at,
      recordedAt: at,
      titleKey,
      ...(entry.object === '' ? {} : { titleParams: { object: entry.object } }),
      detailRef: { requestKey: entry.requestKey, ...(entry.groupName === undefined ? {} : { groupName: entry.groupName }) },
      payload: {
        kind: entry.kind,
        processText: entry.processText,
        deliverable: entry.deliverable,
        botName: entry.botName,
        requestKey: entry.requestKey,
        at: entry.at,
        summary: entry.summary,
        ...(entry.objectFallback === undefined ? {} : { objectFallback: entry.objectFallback }),
        ...(entry.summaryFallback === undefined ? {} : { summaryFallback: entry.summaryFallback }),
        ...(entry.boardNotified === undefined ? {} : { boardNotified: entry.boardNotified }),
        ...(entry.boardReason === undefined ? {} : { boardReason: entry.boardReason }),
        ...(entry.deliveryStatus === undefined ? {} : { deliveryStatus: entry.deliveryStatus }),
        ...(entry.deliveryChannel === undefined ? {} : { deliveryChannel: entry.deliveryChannel }),
        ...(entry.deliveryAt === undefined ? {} : { deliveryAt: entry.deliveryAt }),
        ...(entry.step === undefined ? {} : { step: entry.step })
      }
    } satisfies WorkLogEntryInput
    appendVersioned(workLog, row, () => row.payload, { throwOnFailure: true })
  } catch (error) {
    // 同一 requestKey 是 DSH 重放/重试的正常形状：唯一键撞上就是「已经记过」。
    if (String(error).includes('UNIQUE constraint failed')) return 'duplicate'
    throw error
  }
  return 'written'
}

/** 目标 bot 名 → 生肖：先按角色表全名，再按「 · 」前的那一段（改名副本里常见）。 */
export function actorKeyOfBotName(botName: string): string | undefined {
  const trimmed = botName.trim()
  const leads = capabilityRegistryAgentRoster.list().filter((role) => role.role === 'lead')
  const fullTitleOf = (role: (typeof leads)[number]): string => {
    const title = role.title['zh-CN']
    const roleTitle = role.roleTitle?.['zh-CN']
    return roleTitle === undefined || roleTitle === '' ? title : `${title} · ${roleTitle}`
  }
  const exact = leads.find((role) => fullTitleOf(role) === trimmed)
  if (exact !== undefined) return exact.agentId
  const base = trimmed.split(' · ')[0]?.trim()
  if (base === undefined || base === '') return undefined
  return leads.find((role) => role.title['zh-CN'] === base)?.agentId
}

function titleKeyOf(declaration: WorkLogActorDeclaration): string | undefined {
  return declaration.titleKeys.find((key) => key.endsWith('.aiAction'))
}
