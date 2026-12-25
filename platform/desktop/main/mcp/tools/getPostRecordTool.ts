/**
 * Owner: platform/desktop/main/composition。
 *
 * `get_post_record`：祖师爷的**只读**留痕口（2026-12-15 用户：
 * 「你在频道问『这一单每步都交了什么』『刚才那篇审稿怎么说的』→ 它查了照实答」）。
 *
 * ## 四条边界
 *
 * ```
 * ① **只读**：只取产品注册的 reader（按 workKey 取这条记录的每一版与每步原文）；不写、不改状态、不触发动作。
 * ② **原样**：每步原文照给、不摘要、不改写、不截断（读者要的就是他自己群里那句话）。
 * ③ **不猜**：票据查不到 / 记录已清 / 进程重启过 → 如实说「查不到这一单」，不编、不回落别的单。
 * ④ **不上屏内部 id**：workKey、roomId 只当参数用，回给模型的话里不出现。
 * ```
 *
 * 与 `post_generation_progress` 的分工：那个只回答「还在跑 / 失败 / 成了」；
 * 这个回答「这一单的每一版、每一步交了什么、审稿怎么说、手机送到没送」。
 */
import type { McpServerTool } from '../../../../mcp/server'
import { postRecordOf, type PostRecordView } from '@platform/ai/agent/capabilities/postGeneration'
import { lookupPostWorkKey } from './generatePostTool'
import { ambiguousPostReplyOf, postLookupCandidateViewsOf } from '../../composition/postLookupAmbiguity'

export const POST_RECORD_NOT_FOUND = '查不到这一单（可能还没开跑，或记录已经清掉了）。'

const line = (parts: readonly (string | undefined)[]): string => parts.filter((part) => part !== undefined && part !== '').join(' · ')

/** 把一单的留痕说成人话：原样、不摘要；没有的段落整段不出现（不写「无」）。 */
export function postRecordLinesOf(view: PostRecordView): string {
  const out: string[] = []
  out.push(`第 ${String(view.latest.revision)} 版 · ${view.latest.status}${view.latest.object === '' ? '' : ` · ${view.latest.object}`}${view.latest.at === '' ? '' : ` · ${view.latest.at}`}`)
  if (view.latest.summary !== undefined && view.latest.summary !== '') out.push(view.latest.summary)
  if (view.steps.length > 0) {
    out.push('', '每步交了什么（原文）：')
    for (const step of view.steps) {
      out.push(line([`· ${step.at}`, step.actor, step.name]) + `\n${step.data}`)
    }
  }
  if (view.prep !== undefined) {
    const entries = Object.entries(view.prep)
    if (entries.length > 0) {
      out.push('', '开工前各项：')
      for (const [name, value] of entries) out.push(`· ${name}：${value === null ? '未记录' : value}`)
    }
  }
  if (view.sourcePack !== undefined) {
    out.push('', '原文/素材包（sourcePack，原样）：', JSON.stringify(view.sourcePack))
  }
  if (view.reviews !== undefined && view.reviews.length > 0) {
    out.push('', '审稿：')
    for (const review of view.reviews) out.push(`· ${review.kind}：${review.data}`)
  }
  if (view.delivery !== undefined && view.delivery !== '') out.push('', `手机送达：${view.delivery}`)
  return out.join('\n')
}

export type GetPostRecordToolDeps = Readonly<{
  /** 用例注入：默认读产品注册的只读 reader。 */
  recordOf?: (workKey: string) => PostRecordView | undefined
  /** 用例注入：默认按票据查，没给票据就用最近一单。 */
  workKeyOf?: (ticket: string) => string | undefined
  /** 用例注入：默认走 lookupPostWorkKey（内存票据 → 单号 → 群名匹配）。 */
  resolve?: (ticket: string) => { workKey?: string; candidates?: readonly { workKey: string; groupName: string }[] }
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

export function createGetPostRecordTool(deps: GetPostRecordToolDeps = {}): McpServerTool {
  const read = deps.recordOf ?? postRecordOf
  // 先看「命中了没有」：多条命中要单独答（与「没有这一单」分开）。
    // 注入了 workKeyOf 的用例沿用旧口；否则走 lookupPostWorkKey（内存票据 → 单号 → 群名）。
  const resolve = deps.resolve ?? ((ticket: string) => {
    const fromInjected = deps.workKeyOf?.(ticket)
    return fromInjected === undefined ? lookupPostWorkKey(ticket) : { workKey: fromInjected }
  })
  return {
    name: 'get_post_record',
    description:
      '查「生成帖子」某一单的完整留痕（只读、原样）：第几版、状态与对象、每步谁交了什么原文、'
      + '开工前各项、审稿结论、手机送达状态。读者问「这一单每步都交了什么 / 刚才那篇审稿怎么说的」时用它。'
      + '不传单号就按这个频道最近一单。查不到就照实说查不到，不要猜、不要拿别的单顶替。',
    inputSchema: {
      type: 'object',
      properties: {
        ticket: { type: 'string', description: '这一单的单号（或群名）；不传就按最近一单查' }
      },
      required: [],
      additionalProperties: false
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { ticket?: unknown }
      const ticket = typeof input.ticket === 'string' ? input.ticket.trim() : ''
      const resolution = resolve(ticket)
      if (resolution.candidates !== undefined && resolution.candidates.length > 0) {
        deps.log?.('post-record-ambiguous', { count: resolution.candidates.length })
        return {
          content: [{ type: 'text' as const, text: ambiguousPostReplyOf(resolution.candidates) }],
          structuredContent: { found: false, state: 'ambiguous', candidates: postLookupCandidateViewsOf(resolution.candidates) }
        }
      }
      const workKey = resolution.workKey
      if (workKey === undefined) {
        deps.log?.('post-record-not-found', { hasTicket: ticket !== '' })
        return {
          content: [{ type: 'text' as const, text: POST_RECORD_NOT_FOUND }],
          structuredContent: { found: false }
        }
      }
      const view = read(workKey)
      if (view === undefined) {
        deps.log?.('post-record-not-found', { hasTicket: ticket !== '' })
        return {
          content: [{ type: 'text' as const, text: POST_RECORD_NOT_FOUND }],
          structuredContent: { found: false }
        }
      }
      return {
        content: [{ type: 'text' as const, text: postRecordLinesOf(view) }],
        structuredContent: {
          found: true,
          revision: view.latest.revision,
          status: view.latest.status,
          versions: view.versions,
          stepCount: view.steps.length
        }
      }
    }
  }
}
