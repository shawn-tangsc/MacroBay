/**
 * 建群那一步（2026-12-12 真机：`group-create outcome=failed ms=40014`——群其实建成了，
 * 只是 `GROUP:` 回执回来时已经撞上 45 秒的闸）。
 *
 * 三条：
 * 1. 建群走 **90 秒**的单问闸（建群＋拉 6 人本来就慢）；
 * 2. 超时/没回执时**补问最多两次**「群建好了吗？建好回 `GROUP:<群名>`，没建回 `NONE`」；
 * 3. 补问回 `GROUP:` 当成功，并记 `group-late-receipt`（warn）；回 `NONE` 才算失败。
 */
import type { AskOtherResult } from '@platform/ai/agent/capabilities/askBot'

import { POST_GROUP_CREATE_TIMEOUT_MS } from './postWorkflowTimeouts'
import { parseGroupNoticeStatus, parseGroupReply } from './publishGroupRequest'
import { beginChiefProductWorkLog } from './chiefActionWorkLog'

const PROBE_GOAL = '群建好了吗？建好了只回一行：GROUP:<群名>；没建成就只回一行：NONE。不要解释。'

export type GroupCreateOutcome = Readonly<{
  /** 拿到的群名；没建成就是 undefined。 */
  name?: string
  /** 是补问拿回来的（迟到回执）。 */
  late: boolean
  /** 最后一次失败码（只用于日志）。 */
  code?: string
  /** 建群那一行里带的公告状态（建群与设公告合成一次调用，2026-12-12）。 */
  notice?: Readonly<{ status: 'ok' | 'fail' | 'absent'; reason?: string }>
}>

export async function createGroupWithProbes(input: Readonly<{
  hostName: string
  goal: string
  askOther: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
  deadline: <T>(work: Promise<T>) => Promise<Readonly<{ ok: true; value: T }> | Readonly<{ ok: false }>>
  overBudget: () => boolean
  log: (event: string, fields: Record<string, unknown>) => void
  requestKey: string
}>): Promise<GroupCreateOutcome> {
  const ask = async (goal: string, step: string): Promise<Readonly<{ ok: boolean; text: string; code?: string }>> => {
    const asked = await input.deadline(input.askOther({ botName: input.hostName, goal }))
    if (!asked.ok) return { ok: false, text: '', code: 'timeout' }
    const result = asked.value
    input.log('ask-bot-post-step', {
      requestKey: input.requestKey, step, chars: goal.length,
      outcome: result.ok ? 'ok' : 'failed', ...(result.ok ? {} : { code: result.code })
    })
    return result.ok ? { ok: true, text: result.text } : { ok: false, text: '', code: result.code }
  }

  const chiefAction = beginChiefProductWorkLog({
    kind: 'openGroup',
    workKey: `chief:open-group:${input.requestKey}`,
    log: input.log
  })
  const settle = (outcome: GroupCreateOutcome): GroupCreateOutcome => {
    if (outcome.name !== undefined) chiefAction.finish({ roomName: outcome.name })
    else chiefAction.fail(outcome.code ?? 'group-create-failed')
    return outcome
  }
  const first = await ask(input.goal, 'group-create')
  const direct = first.ok ? parseGroupReply(first.text) ?? undefined : undefined
  if (direct !== undefined) return settle(Object.freeze({ name: direct, late: false, notice: parseGroupNoticeStatus(first.text) }))

  for (let probe = 1; probe <= 2 && !input.overBudget(); probe += 1) {
    const again = await ask(PROBE_GOAL, 'group-create-probe')
    if (!again.ok) continue
    if (/^NONE$/mu.test(again.text.trim())) return settle(Object.freeze({ late: false, ...(again.code === undefined ? {} : { code: again.code }) }))
    const late = parseGroupReply(again.text) ?? undefined
    if (late !== undefined) return settle(Object.freeze({ name: late, late: true, notice: parseGroupNoticeStatus(again.text) }))
  }
  return settle(Object.freeze({ late: false, ...(first.code === undefined ? {} : { code: first.code }) }))
}

/** 建群这一步的单问上限（导出给用例断言：必须是 90 秒，不是 45）。 */
export const GROUP_CREATE_TIMEOUT_MS = POST_GROUP_CREATE_TIMEOUT_MS
