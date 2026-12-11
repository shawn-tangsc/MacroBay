import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import { GROUP_HOST_BOT } from './publishGroupRequest'
import { draftFetchQuestion, parseFetchedDraft, parseGroupConclusion } from './postWorkflowPrompts'

/**
 * 取稿的兜底与定性（从 postWorkflow 抽出来：主文件撞 500 行门禁）。
 *
 * 两件事：
 * 1. 第一次没取到 `<稿>` → 等一个窗口**再问群里一次**（最多一次），仍没有才算没取到；
 * 2. 群里那份 `<结论>` 以「**驳回：**」开头 → 这是编辑的正常结论（refused），不是流程故障；
 *    「终止：」或没有结论 → 不当作驳回，仍走失败。
 */
export type DraftFetchOutcome = Readonly<{
  draft?: string
  conclusion?: string
  refusal?: string
}>

export async function fetchDraftWithRetry(input: Readonly<{
  initialText: string
  groupName?: string
  askOther: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
  withDeadline: (work: Promise<AskOtherResult>) => Promise<AskOtherResult>
  waitMs: (ms: number) => Promise<void>
  quotaWaitMs: number
  onRetry: (input: Readonly<{ chars: number; outcome: string }>) => void
}>): Promise<DraftFetchOutcome> {
  let text = input.initialText
  let draft = parseFetchedDraft(text)
  let conclusion = parseGroupConclusion(text)
  if (draft === undefined && input.groupName !== undefined) {
    await input.waitMs(input.quotaWaitMs)
    const refetched = await input.withDeadline(input.askOther({
      botName: GROUP_HOST_BOT, goal: draftFetchQuestion(input.groupName)
    }))
    if (refetched.ok) {
      text = refetched.text
      conclusion = parseGroupConclusion(text) ?? conclusion
      draft = parseFetchedDraft(text)
      input.onRetry({ chars: text.length, outcome: draft === undefined ? 'incomplete' : 'ok' })
    }
  }
  const refusal = conclusion !== undefined && conclusion.startsWith('驳回：')
    ? conclusion.slice('驳回：'.length).trim()
    : ''
  return Object.freeze({
    ...(draft === undefined ? {} : { draft }),
    ...(conclusion === undefined ? {} : { conclusion }),
    ...(refusal === '' ? {} : { refusal })
  })
}
