/**
 * `ask_bot` 的 MCP 工具外壳（2026-12-10 从 `bypassEmbedAskBot.ts` 抽出来的一层）。
 *
 * 为什么单独成文件：原语（解析 / 配额 / 同步窗口 / workflow / 投递）与「工具长什么样」
 * 不是一件事；文件体积门禁 500 行，抽的是职责不是行数。原语文件继续 re-export，调用方不用改。
 *
 * 一条硬约束：`workflow` 的可选值**运行期**由注册表生成（getter），平台代码里不写任何产品词。
 */

import { ASK_BOT_GOAL_LIMIT } from './bypassEmbedAskBotLimits.ts'
import type { createAskBot } from './bypassEmbedAskBot.ts'

export function createAskBotTool(
  askBot: ReturnType<typeof createAskBot>,
  workflowNames: () => readonly string[],
  /** 异常观测出口（2026-12-10 真机：`mcp-tool-called` 有、handler 内部日志一行没有，卡在抛错之前）。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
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
      + '结果拿不到就照实回读者，不要猜；群里角色之间交接用 `delegate_work` 把活派给下一位（填同群成员的完整名），'
      + '`ask_bot` 只留给「工作流叫某个角色办它自己那一单」。',
    readOnly: false,
    get inputSchema() {
      return {
        type: 'object',
        properties: {
          botName: { type: 'string', description: '完整角色名（例如「戌狗 · 永续持仓」），必须与花名册一致' },
          goal: { type: 'string', description: `要它做的事；不超过 ${ASK_BOT_GOAL_LIMIT} 字` },
          workflow: { type: 'string', enum: [...workflowNames()], description: '用哪种办理方式（运行时由注册表给出）' },
          requestKey: {
            type: 'string',
            description: '同一次触发用同一个键；10 分钟内重复只办一次。新单用 post-<英文短名>-<YYYYMMDD>；'
              + '重试沿用同一个号；重发同一素材换号（post-<英文短名>-<YYYYMMDD>-r2、-r3），平台不自动派生；'
              + '历史键（liuyao-post-…）照常能读写，不用迁移、不要改写旧键'
          }
        },
        required: ['botName', 'goal', 'workflow']
      }
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { botName?: unknown; goal?: unknown; workflow?: unknown; requestKey?: unknown }
      // ① 进 handler 第一行就记：只记键名，正文一个字都不进日志。
      log?.('ask-bot-tool-enter', { tool: 'ask_bot', argKeys: Object.keys(input).sort() })
      try {
        const outcome = await askBot.ask({
          botName: String(input.botName ?? ''),
          goal: String(input.goal ?? ''),
          workflow: String(input.workflow ?? ''),
          ...(typeof input.requestKey === 'string' && input.requestKey !== '' ? { requestKey: input.requestKey } : {})
        })
        if (outcome.ok) {
          const silent = 'silent' in outcome && outcome.silent === true
          return {
            content: [{ type: 'text' as const, text: outcome.text }],
            structuredContent: silent ? { silent: true } : { text: outcome.text, deliverable: outcome.text }
          }
        }
        // ③ 三个提前 return（未注册 workflow / 目标解析失败 / caller 缺上下文）都会走到这里：
        //   一律留一行，否则日志里只有 enter、看不出它停在哪一档。
        log?.('ask-bot-tool-outcome', { ok: false, code: outcome.failure.code })
        return {
          content: [{ type: 'text' as const, text: outcome.failure.text }],
          structuredContent: { failure: outcome.failure.code },
          isError: true
        }
      } catch (error) {
        // ② 抛错只进日志（原文 + 栈头），返回给模型的是我们自己的失败句，绝不把异常原文当文案。
        log?.('ask-bot-tool-failed', {
          message: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? (error.stack ?? '').split('\n').slice(0, 8) : [],
          argKeys: Object.keys(input).sort()
        })
        return {
          content: [{ type: 'text' as const, text: '这次没派出去：工具这边出错了，详情记在本地日志里。' }],
          structuredContent: { failure: 'tool-failed' },
          isError: true
        }
      }
    }
  }
}
