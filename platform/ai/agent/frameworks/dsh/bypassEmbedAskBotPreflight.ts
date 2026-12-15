/**
 * `ask_bot` 的前置闸（从 505 行的主文件抽出来，体积门禁只减不增）：
 *  - goal 超长 → goal-too-long；
 *  - 给了 workflow 但没注册 → workflow-unknown（不回落）；
 * 两条都在解析目标、查素材之前，行为与抽离前一致。
 */

import { askBotFailureText, type AskBotFailureCode } from './bypassEmbedAskBotFailureText.ts'
import { ASK_BOT_GOAL_LIMIT } from './bypassEmbedAskBotLimits.ts'

export type AskBotPreflightResult =
  | Readonly<{ ok: true; baseGoal: string }>
  | Readonly<{ ok: false; failure: Readonly<{ code: AskBotFailureCode; text: string }> }>

export function guardAskBotGoal(input: Readonly<{
  goal: string
  workflow?: string
  requestKey?: string
  hasWorkflow: (name: string) => boolean
  workflowNames: () => readonly string[]
  log?: (event: string, fields: Record<string, unknown>) => void
}>): AskBotPreflightResult {
  const baseGoal = input.goal.trim()
  if (baseGoal.length > ASK_BOT_GOAL_LIMIT) {
    return { ok: false, failure: { code: 'goal-too-long', text: askBotFailureText('goal-too-long') } }
  }
  // 没给 workflow = 普通提问；给了就必须是注册过的，不回落。
  if (input.workflow !== undefined && !input.hasWorkflow(input.workflow)) {
    const names = input.workflowNames()
    input.log?.('ask-bot-workflow-unknown', { requestKey: input.requestKey, requested: input.workflow, names })
    return {
      ok: false,
      failure: {
        code: 'workflow-unknown',
        text: askBotFailureText('workflow-unknown', { requested: input.workflow, workflows: names })
      }
    }
  }
  return { ok: true, baseGoal }
}
