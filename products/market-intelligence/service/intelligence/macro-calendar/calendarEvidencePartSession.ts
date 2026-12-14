import type {
  AgentSessionEntity as SessionRef, CreateAgentSessionDto, CreateAgentSessionMessagesDto
} from '@platform/ai/agent-platform/schemas/sessionSchemas'

/**
 * **一次任务一份独立上下文（part）**（架构师 2026-12-12，规范 §3.6）。
 *
 * 不建群之后，隔离不跟着丢：每**真派出去一次**开一个只装这件事的上下文，跑完把结论与证据落库、
 * 上下文留档（不关闭、不删除）。
 *
 * 身份是 `originRef = <requestKey>@<dispatchedAt>`（两个键各管一件事）：
 * - `requestKey` 是任务身份（任务链 `calendar-evidence:<requestKey>` 用它串）；
 * - `dispatchedAt` 是本次真派出去的时刻（队列行 `last_attempt_at`），重试/重派换了时刻就换一个干净上下文。
 *
 * 三种情况因此是固定的：**同一尝试重放**（时刻不变）→ 命中同一条，不新建；**重试**（时刻变）→ 新 part，
 * 旧 part 留档；**手动重派**（时刻变）→ 新 part，`requestKey` 不变、不重复记账。
 *
 * 与 `analysis/analysisRunSession.ts` 同一条写法（`findAgentSessionByAutomationRef` → 没有才
 * `createAgentSession`），只是政策不同：那边是一次分析运行，这边是一次取证派单。
 */
export const calendarEvidencePartPolicy = Object.freeze({
  /** 取证归丑牛：会话挂在它名下，殿里点回去看到的是同一个作者的档。 */
  agentId: 'zodiac-ox',
  descriptionPrefix: 'calendar-evidence-part:',
  origin: 'automation' as const,
  originGroup: 'market-calendar-evidence' as const,
  moduleName: Object.freeze({ 'zh-CN': '日历取证', 'en-US': 'Calendar evidence' })
})

export type EvidencePartPorts = Readonly<{
  findAgentSessionByAutomationRef?: (agentId: string, originRef: string) => Promise<SessionRef | null>
  createAgentSession?: (input: CreateAgentSessionDto) => Promise<SessionRef>
  appendAgentSessionMessages?: (input: CreateAgentSessionMessagesDto) => Promise<unknown>
  log?: (event: string, fields: Record<string, unknown>) => void
}>

/** 会话身份：任务身份 ＋ 本次派出去的时刻（重试换时刻＝换一个干净上下文）。 */
export function evidencePartOriginRefOf(requestKey: string, dispatchedAt: string): string {
  return `${requestKey}@${dispatchedAt}`
}

/**
 * 开（或复用）这一次派单的上下文。
 *
 * **开不出来按旁路**（与建群同例）：返回 `undefined` 并留一行具名日志，任务照跑——
 * 把「场地没开」写成「活没干」是错的，所以这里不抛、不写状态、不占 `reasonCode`。
 */
export async function ensureEvidencePart(
  ports: EvidencePartPorts,
  input: Readonly<{ requestKey: string; dispatchedAt: string }>
): Promise<string | undefined> {
  return ensurePart(ports, {
    originRef: evidencePartOriginRefOf(input.requestKey, input.dispatchedAt),
    name: calendarEvidencePartPolicy.moduleName['zh-CN'],
    descriptionPrefix: calendarEvidencePartPolicy.descriptionPrefix
  })
}

/**
 * 通用入口：**手动解读**这类「一次请求一份上下文」也走同一处（用户 2026-12-13 的诊断要求），
 * 身份由调用方给（`manual-interpretation:<eventKey>@<requestedAt>`），不另造一套开会话逻辑。
 * 开不出来按旁路：返回 undefined + 具名日志，绝不判失败。
 */
export async function ensurePart(
  ports: EvidencePartPorts,
  input: Readonly<{ originRef: string; name: string; descriptionPrefix: string }>
): Promise<string | undefined> {
  const originRef = input.originRef
  if (ports.findAgentSessionByAutomationRef === undefined || ports.createAgentSession === undefined) {
    ports.log?.('calendar.evidence-part.port-missing', { originRef })
    return undefined
  }
  try {
    const found = await ports.findAgentSessionByAutomationRef(calendarEvidencePartPolicy.agentId, originRef)
    if (found !== null) return found.id
    const created = await ports.createAgentSession({
      agentId: calendarEvidencePartPolicy.agentId,
      name: input.name,
      description: `${input.descriptionPrefix}${originRef}`,
      workspace: { type: 'system' },
      origin: calendarEvidencePartPolicy.origin,
      originGroup: calendarEvidencePartPolicy.originGroup,
      originRef
    } as CreateAgentSessionDto)
    return created.id
  } catch (error) {
    // 会话是记录的附加物：开不出来不影响这一趟取证。
    ports.log?.('calendar.evidence-part.create-failed', {
      originRef, message: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}

/**
 * 往这个上下文里追加**一条**给读者看的消息（开工一句 / 结束一句）。
 *
 * 会话是给用户看的：**不贴提示词、不贴模型原文**，只写「开始做什么、结果是什么」。
 * 追加失败只记具名日志——会话是记录的附加物，写不进去不影响这一趟活。
 */
export async function appendEvidencePartNote(
  ports: EvidencePartPorts,
  input: Readonly<{ sessionId: string; text: string }>
): Promise<void> {
  if (ports.appendAgentSessionMessages === undefined) return
  try {
    await ports.appendAgentSessionMessages({
      sessionId: input.sessionId,
      messages: [{ role: 'system' as const, data: { parts: [{ type: 'text' as const, text: input.text }] } }]
    })
  } catch (error) {
    ports.log?.('calendar.evidence-part.append-failed', {
      sessionId: input.sessionId, message: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * 收档：结果 + 依据。
 *
 * 2026-12-15 用户点开「丑牛 · 事件监听台」看到的是空的：那个会话里**只有这一条**「本任务结束」，
 * 模型在会话外跑、正文也没进来。现在结束那句要带上结果本身（成功带正文首段 / 失败带人话原因），
 * 开工那句由调用方在真正开始前写——一个 part 至少两句，点开就有内容。
 *
 * `result` 由调用方给（正文首段或失败人话），这里只拼「结果/依据」那层壳。
 */
export async function appendEvidencePartEnd(
  ports: EvidencePartPorts,
  input: Readonly<{
    sessionId: string
    requestKey: string
    succeeded: boolean
    workLogKey: string
    /** 成功时：正文首段（过长由调用方截）；失败时：这次没成的**人话**原因。 */
    result?: string
    /** 结果被截断过：补一句「全文在日历详情」，别让读者以为正文只有这些。 */
    truncated?: boolean
  }>
): Promise<void> {
  const result = input.result === undefined || input.result.trim() === '' ? undefined : input.result.trim()
  const text = [
    `本任务结束 · 结果：${input.succeeded ? '成功' : '失败'}`,
    ...(result === undefined ? [] : [`${input.succeeded ? '正文' : '这次没有拿到结果'}：${result}`]),
    ...(input.truncated === true ? ['（全文在日历详情）'] : []),
    `依据：${input.workLogKey}`
  ].join(' · ')
  await appendEvidencePartNote(ports, { sessionId: input.sessionId, text })
}
