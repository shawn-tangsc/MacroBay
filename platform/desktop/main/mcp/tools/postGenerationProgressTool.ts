/**
 * Owner: platform/desktop/main/composition。
 *
 * `post_generation_progress`：给祖师爷的**只读**进度口（2026-12-13 用户：
 * 「核心框架这里，要做的是，配合祖师爷，时刻关注进度，如果真的失败了，才让祖师爷返回结果」）。
 *
 * ## 三条边界
 *
 * ```
 * ① 只读：只调产品注册的 reader（按 workKey 取最新一版），不写、不改状态、不触发任何动作。
 * ② 不猜：工单查不到（没这个票据 / 记录已清 / 进程重启过）就如实说「查不到这一单」。
 * ③ 三种回执：还在跑只说进度（不给结论、不说「没出稿」、不说「稍后再试」）；
 *    已失败说「失败了，卡在 X」那段；已成功说稿已推、不重复贴。
 * ```
 */
import type { McpServerTool } from '../../../../mcp/server'
import {
  postGenerationProgressOf,
  type PostGenerationProgress
} from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'
import { lookupPostWorkKey } from './generatePostTool'
import { ambiguousPostReplyOf, postLookupCandidateViewsOf } from '../../composition/postLookupAmbiguity'

export const PROGRESS_NOT_FOUND = '查不到这一单（可能还没开跑，或记录已经清掉了）。'
export const PROGRESS_DONE = '已完成：稿已经推给读者了，不重复贴。'

/** 把一版记录说成一句人话（只读；没拿到就是查不到）。 */
export function progressLineOf(progress: PostGenerationProgress): string {
  const detail = progress.detail.trim()
  if (!progress.settled) return `还在跑：${detail === '' ? '暂时没有新的进展' : detail}`
  if (progress.status === 'succeeded') return PROGRESS_DONE
  return `失败了，${detail === '' ? '卡点未记录' : detail}`
}

export type PostGenerationProgressToolDeps = Readonly<{
  log?: (event: string, fields?: Record<string, unknown>) => void
  /** 用例注入：默认读产品注册的只读 reader。 */
  progressOf?: (workKey: string) => PostGenerationProgress | undefined
  /** 用例注入：默认按票据查，没给票据就用最近一单。 */
  workKeyOf?: (ticket: string) => string | undefined
  /** 用例注入：默认走 lookupPostWorkKey（内存票据 → 单号 → 群名匹配）。 */
  resolve?: (ticket: string) => { workKey?: string; candidates?: readonly { workKey: string; groupName: string }[] }
}>

export function createPostGenerationProgressTool(deps: PostGenerationProgressToolDeps = {}): McpServerTool {
  const read = deps.progressOf ?? postGenerationProgressOf
    // 注入了 workKeyOf 的用例沿用旧口；否则走 lookupPostWorkKey（内存票据 → 单号 → 群名）。
  const resolve = deps.resolve ?? ((ticket: string) => {
    const fromInjected = deps.workKeyOf?.(ticket)
    return fromInjected === undefined ? lookupPostWorkKey(ticket) : { workKey: fromInjected }
  })
  const workKeyOf = deps.workKeyOf ?? ((ticket: string): string | undefined => resolve(ticket).workKey)
  return {
    name: 'post_generation_progress',
    description:
      '查「生成帖子」这一单现在怎么样了（只读）。读者问「好了吗 / 到哪了」时先查它再答：'
      + '还在跑就只说进度；已失败说卡点；已成功说稿已推、不重复贴；查不到就说查不到，不许猜。',
    inputSchema: {
      type: 'object',
      properties: {
        ticket: { type: 'string', description: 'generate_post 受理时给的票据；不传就按最近一单查' }
      },
      required: []
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { ticket?: unknown }
      const ticket = typeof input.ticket === 'string' ? input.ticket.trim() : ''
      const resolution = resolve(ticket)
      if (resolution.candidates !== undefined && resolution.candidates.length > 0) {
        deps.log?.('post-generation-progress-ambiguous', { count: resolution.candidates.length })
        return {
          content: [{ type: 'text' as const, text: ambiguousPostReplyOf(resolution.candidates) }],
          structuredContent: { found: false, state: 'ambiguous', candidates: postLookupCandidateViewsOf(resolution.candidates) }
        }
      }
      const workKey = resolution.workKey
      if (workKey === undefined) {
        deps.log?.('post-generation-progress-not-found', { hasTicket: ticket !== '' })
        return {
          content: [{ type: 'text' as const, text: PROGRESS_NOT_FOUND }],
          structuredContent: { found: false }
        }
      }
      const progress = read(workKey)
      if (progress === undefined) {
        deps.log?.('post-generation-progress-not-found', { hasTicket: ticket !== '' })
        return {
          content: [{ type: 'text' as const, text: PROGRESS_NOT_FOUND }],
          structuredContent: { found: false }
        }
      }
      return {
        content: [{ type: 'text' as const, text: progressLineOf(progress) }],
        structuredContent: { found: true, status: progress.status, settled: progress.settled }
      }
    }
  }
}
