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
  const originRef = evidencePartOriginRefOf(input.requestKey, input.dispatchedAt)
  if (ports.findAgentSessionByAutomationRef === undefined || ports.createAgentSession === undefined) {
    ports.log?.('calendar.evidence-part.port-missing', { originRef })
    return undefined
  }
  try {
    const found = await ports.findAgentSessionByAutomationRef(calendarEvidencePartPolicy.agentId, originRef)
    if (found !== null) return found.id
    const created = await ports.createAgentSession({
      agentId: calendarEvidencePartPolicy.agentId,
      name: calendarEvidencePartPolicy.moduleName['zh-CN'],
      description: `${calendarEvidencePartPolicy.descriptionPrefix}${originRef}`,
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
 * 收档：往会话追加**一条**系统消息（结果 + 依据），不关闭不删除。
 * 不含提示词、不含模型原文——那些在库里各有一份，不复制进会话。
 */
export async function appendEvidencePartEnd(
  ports: EvidencePartPorts,
  input: Readonly<{ sessionId: string; requestKey: string; succeeded: boolean; workLogKey: string }>
): Promise<void> {
  if (ports.appendAgentSessionMessages === undefined) return
  const text = `本任务结束 · 结果：${input.succeeded ? '成功' : '失败'} · 依据：${input.workLogKey}`
  try {
    await ports.appendAgentSessionMessages({
      sessionId: input.sessionId,
      messages: [{ role: 'system' as const, data: { parts: [{ type: 'text' as const, text }] } }]
    })
  } catch (error) {
    ports.log?.('calendar.evidence-part.append-failed', {
      sessionId: input.sessionId, message: error instanceof Error ? error.message : String(error) })
  }
}
