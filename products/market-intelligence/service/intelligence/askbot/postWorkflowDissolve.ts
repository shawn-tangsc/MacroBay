import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import { GROUP_HOST_BOT, buildDissolveRequestGoal } from './publishGroupRequest'

/**
 * 解散任务群（用户 2026-12-11：**暂时都不自动解散，群都留着**）。
 *
 * 从 `postWorkflow.ts` 抽出来两件事：一是它会顶到 500 行门禁；二是这段开回来后是独立一步。
 * 边界不变：解散失败只记日志，不影响已经投出去的稿；已经解过一次就不再发。
 */
export function createGroupDissolver(input: Readonly<{
  requestKey: string
  askOther: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
  withDeadline: (work: Promise<AskOtherResult>) => Promise<AskOtherResult>
  waitMs: (ms: number) => Promise<void>
  quotaWaitMs: number
  log: (event: string, fields: Record<string, unknown>) => void
}>): Readonly<{
  dissolveQuietly: (groupName: string | undefined) => Promise<void>
  dissolveWithQuotaRetry: (goal: string) => Promise<{ ok: boolean; code?: string }>
}> {
  let dissolved = false

  const send = async (goal: string): Promise<{ ok: boolean; code?: string }> => {
    const result = await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
    return result.ok ? { ok: true } : { ok: false, code: result.code }
  }

  return Object.freeze({
    async dissolveQuietly(groupName) {
      if (groupName === undefined || dissolved) return
      dissolved = true
      try {
        const result = await send(buildDissolveRequestGoal(groupName))
        input.log('ask-bot-post-step', {
          requestKey: input.requestKey, step: 'group-dissolve', chars: 0,
          outcome: result.ok ? 'ok' : 'failed', ms: 0,
          ...(result.ok ? {} : { code: result.code })
        })
      } catch (error) {
        console.warn('askbot-group-dissolve-failed', {
          requestKey: input.requestKey,
          message: error instanceof Error ? error.message : String(error)
        })
      }
    },

    /** 撞配额不抬限额：等一个窗口（默认 60 秒）再重试一次；仍失败只记日志。 */
    async dissolveWithQuotaRetry(goal) {
      let result = await send(goal)
      if (!result.ok && result.code === 'quota-exceeded') {
        await input.waitMs(input.quotaWaitMs)
        result = await send(goal)
      }
      return result
    }
  })
}
