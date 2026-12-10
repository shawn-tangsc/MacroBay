/**
 * `ask_bot` 的 MCP 工具外壳（2026-12-10 从 `bypassEmbedAskBot.ts` 抽出来的一层）。
 *
 * 为什么单独成文件：原语（解析 / 配额 / 同步窗口 / workflow / 投递）与「工具长什么样」
 * 不是一件事；文件体积门禁 500 行，抽的是职责不是行数。原语文件继续 re-export，调用方不用改。
 *
 * 一条硬约束：`workflow` 的可选值**运行期**由注册表生成（getter），平台代码里不写任何产品词。
 */

import { ASK_BOT_GOAL_LIMIT } from './bypassEmbedAskBotLimits'
import type { createAskBot } from './bypassEmbedAskBot'

export function createAskBotTool(
  askBot: ReturnType<typeof createAskBot>,
  callerBotId: string,
  workflowNames: () => readonly string[]
): {
  name: 'ask_bot'
  description: string
  inputSchema: Record<string, unknown>
  readOnly: false
  call: (input: unknown) => Promise<{ content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }>
} {
  return {
    name: 'ask_bot',
    description:
      '让花名册里的另一个角色去做一件事，等它答完把正文交回来。目标按完整角色名指定。'
      + 'workflow 决定这件事怎么办（由工作流自己定义，平台只负责问与答）；'
      + '可选值就是 inputSchema 里 enum 那一串，会随注册表变化（别凭记忆猜）；不认识的 workflow 会被拒绝，返回里会列出当前可选值。'
      + '结果拿不到就照实回读者，不要猜；不要用 delegate_work 派活。',
    readOnly: false,
    get inputSchema() {
      return {
        type: 'object',
        properties: {
          botName: { type: 'string', description: '完整角色名（例如「戌狗 · 永续持仓」），必须与花名册一致' },
          goal: { type: 'string', description: `要它做的事；不超过 ${ASK_BOT_GOAL_LIMIT} 字` },
          workflow: { type: 'string', enum: [...workflowNames()], description: '用哪种办理方式（运行时由注册表给出）' },
          requestKey: { type: 'string', description: '同一次触发用同一个键；10 分钟内重复只办一次' }
        },
        required: ['botName', 'goal', 'workflow']
      }
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { botName?: unknown; goal?: unknown; workflow?: unknown; requestKey?: unknown }
      const outcome = await askBot.ask({
        botName: String(input.botName ?? ''),
        goal: String(input.goal ?? ''),
        workflow: String(input.workflow ?? ''),
        callerBotId,
        ...(typeof input.requestKey === 'string' && input.requestKey !== '' ? { requestKey: input.requestKey } : {})
      })
      if (outcome.ok) {
        const silent = 'silent' in outcome && outcome.silent === true
        return {
          content: [{ type: 'text' as const, text: outcome.text }],
          structuredContent: silent ? { silent: true } : { text: outcome.text, deliverable: outcome.text }
        }
      }
      return {
        content: [{ type: 'text' as const, text: outcome.failure.text }],
        structuredContent: { failure: outcome.failure.code },
        isError: true
      }
    }
  }
}
