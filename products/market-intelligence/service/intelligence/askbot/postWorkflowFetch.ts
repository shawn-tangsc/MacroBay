import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import { GROUP_HOST_BOT } from './publishGroupRequest'
import { DRAFT_POLL_WAIT_TOKEN, draftPollQuestion, parseFetchedDraft, parseGroupConclusion } from './postWorkflowPrompts'

/**
 * 轮询取稿（2026-12-12 真机：小道童**不会等**）。
 *
 * 00:25:17 那次「开场并等稿」17.8 秒就返回 11 个字——它发完开场就答了，不会挂着等群里写完。
 * 所以改成：开场只发；发完每隔 60 秒问一次「写完了吗」，写完回稿就停。
 *
 * 四条边界：
 * - **最多问 5 次**（约 5 分钟），绝不无限轮询；
 * - 间隔 60 秒是对着「每目标每 60 秒 3 次」的配额定的，**不许为了快改成 5 秒**；
 * - 撞 `quota-exceeded` 是限速不是失败：等一个窗口再问**同一次**一次，不抬限额、不放弃；
 * - `WAIT` 只表示还没写完；既不是 `WAIT` 也没有 `<稿>`（比如「好的」）一样算「没写完」，继续下一轮。
 *
 * `<结论>` 只用来告诉用户发生了什么（驳回/终止/完成），**不参与发不发**——发不发只看有没有 `<稿>`；
 * 「驳回：」开头的结论是编辑的正常判断（refused），不是流程故障。
 */
export const DRAFT_POLL_INTERVAL_MS = 60_000
export const DRAFT_POLL_MAX_ATTEMPTS = 5

export type DraftPollOutcome = Readonly<{
  draft?: string
  conclusion?: string
  refusal?: string
  /** 最后一次问回来的原文（STATE 从这里解析；没有轮询就是空串）。 */
  lastText: string
  /** 真问了几次（撞配额重问同一次不算新的一次）。 */
  attempts: number
}>

export async function pollForDraft(input: Readonly<{
  /** 开场那次的回文（通常只有 KICKOFF:ok；如果它顺手带了结论也认）。 */
  initialText?: string
  groupName?: string
  askOther: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
  withDeadline: (work: Promise<AskOtherResult>) => Promise<AskOtherResult>
  waitMs: (ms: number) => Promise<void>
  intervalMs: number
  maxAttempts: number
  quotaWaitMs: number
  overBudget: () => boolean
  now: () => number
  onPoll: (input: Readonly<{ attempt: number; outcome: 'wait' | 'draft' | 'none'; chars: number; ms: number }>) => void
}>): Promise<DraftPollOutcome> {
  let conclusion = input.initialText === undefined ? undefined : parseGroupConclusion(input.initialText)
  let lastText = ''
  let attempts = 0

  const finish = (draft?: string): DraftPollOutcome => {
    const refusal = conclusion !== undefined && conclusion.startsWith('驳回：')
      ? conclusion.slice('驳回：'.length).trim()
      : ''
    return Object.freeze({
      ...(draft === undefined ? {} : { draft }),
      ...(conclusion === undefined ? {} : { conclusion }),
      ...(refusal === '' ? {} : { refusal }),
      lastText,
      attempts
    })
  }

  // 没有群就没有可问的地方：直接按「没取到」返回（结论能带就带）。
  if (input.groupName === undefined) return finish()

  for (let attempt = 1; attempt <= input.maxAttempts; attempt += 1) {
    if (input.overBudget()) break
    await input.waitMs(input.intervalMs)
    if (input.overBudget()) break
    attempts = attempt
    const begin = input.now()
    const goal = draftPollQuestion(input.groupName)
    let replied = await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
    if (!replied.ok && replied.code === 'quota-exceeded') {
      // 撞配额＝限速，不是失败：等一个窗口再问同一次，不抬限额。
      await input.waitMs(input.quotaWaitMs)
      replied = await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
    }
    const ms = input.now() - begin
    if (!replied.ok) {
      input.onPoll({ attempt, outcome: 'none', chars: 0, ms })
      continue
    }
    lastText = replied.text
    conclusion = parseGroupConclusion(lastText) ?? conclusion
    const draft = parseFetchedDraft(lastText)
    if (draft !== undefined) {
      input.onPoll({ attempt, outcome: 'draft', chars: lastText.length, ms })
      return finish(draft)
    }
    input.onPoll({ attempt, outcome: lastText.trim().toUpperCase() === DRAFT_POLL_WAIT_TOKEN ? 'wait' : 'none', chars: lastText.length, ms })
  }
  return finish()
}
