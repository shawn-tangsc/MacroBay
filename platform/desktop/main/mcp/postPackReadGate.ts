/**
 * Owner: platform/desktop/main/mcp。
 *
 * 写帖群（postgen）取数闸的 MCP 外壳（§9.36.2）：
 * - 规则与归属由 we-media 通过端口注册（平台不 import 能力代码）；
 * - 平台只负责在工具调用前问一次、在放行调用记一次、把 `pack-ref` / `pack-readonly` 变成 MCP 短回执；
 * - 端口没注册/判定抛错时**原样透传**（不拿这个闸影响别的线；错误只落具名日志）。
 */
import type { McpServerTool, McpToolCallContext, McpToolCallResult } from '../../../mcp/server'

export type PostPackReadGateToken = Readonly<{ workKey: string; key: string; ref: string }>

export type PostPackReadGateDecision =
  | Readonly<{
    action: 'allow'
    token?: PostPackReadGateToken
    /** 归属判不了/多单并发等透传时的观测原因；不携带调用参数/正文。 */
    audit?: Readonly<{ reason: string; workKey?: string; orders?: readonly string[] }>
  }>
  | Readonly<{ action: 'pack-ref'; ref: string }>
  | Readonly<{ action: 'pack-readonly' }>

export type PostPackReadGatePorts = Readonly<{
  decide: (input: Readonly<{ toolName: string; args: unknown; caller?: string }>) => PostPackReadGateDecision
  note: (input: Readonly<{ token: PostPackReadGateToken }>) => void
}>

let ports: PostPackReadGatePorts | null = null

/** we-media 启动时注册一次；传 null 清除（测试/卸载）。 */
export function setPostPackReadGatePorts(next: PostPackReadGatePorts | null): void {
  ports = next
}

export function postPackReadGatePorts(): PostPackReadGatePorts | null {
  return ports
}

export const POST_PACK_READONLY_TEXT =
  'pack-readonly：本棒不取数。本单原文/读数以素材单交的 sourcePack 为准，不再调用取数工具、不重试、不另找来源。'

export function postPackRefTextOf(ref: string): string {
  return `pack-ref：本单已取过这条（ref=${ref}），不再重复取数；原文/读数见本单 sourcePack。`
}

export function postPackRefHintOf(ref: string): string {
  return `sourcePackRef：${ref}（写入 sourcePack 时 ref 原样照抄这个值，取数闸按它认同一份原文/读数）`
}

/** 放行取数时把 canonical ref 随工具回执带回给苍鳞：不改原结果首块文本与结构化字段，只追加一行提示。 */
function withCanonicalRef(result: McpToolCallResult, ref: string): McpToolCallResult {
  return {
    ...result,
    content: [...result.content, { type: 'text', text: postPackRefHintOf(ref) }],
    structuredContent: { ...(result.structuredContent ?? {}), sourcePackRef: ref }
  }
}

function receiptOf(decision: Exclude<PostPackReadGateDecision, { action: 'allow' }>): McpToolCallResult {
  if (decision.action === 'pack-ref') {
    return {
      content: [{ type: 'text', text: postPackRefTextOf(decision.ref) }],
      structuredContent: { ok: true, reason: 'pack-ref', ref: decision.ref }
    }
  }
  return {
    isError: true,
    content: [{ type: 'text', text: POST_PACK_READONLY_TEXT }],
    structuredContent: { ok: false, reason: 'pack-readonly' }
  }
}

export function wrapToolWithPostPackReadGate(
  tool: McpServerTool,
  options: Readonly<{ log?: (event: string, fields?: Record<string, unknown>) => void }> = {}
): McpServerTool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    call: async (args: unknown, context?: McpToolCallContext): Promise<McpToolCallResult> => {
      const active = ports
      if (active === null) return tool.call(args, context)
      let decision: PostPackReadGateDecision
      try {
        decision = active.decide({
          toolName: tool.name,
          args,
          ...(context?.caller === undefined || context.caller === '' ? {} : { caller: context.caller })
        })
      } catch (error) {
        options.log?.('post-pack-gate-decide-failed', {
          tool: tool.name,
          message: error instanceof Error ? error.message : String(error)
        })
        return tool.call(args, context)
      }
      if (decision.action !== 'allow') return receiptOf(decision)
      if (decision.audit !== undefined) {
        options.log?.('post-pack-gate-passthrough', {
          tool: tool.name,
          reason: decision.audit.reason,
          ...(decision.audit.workKey === undefined ? {} : { workKey: decision.audit.workKey }),
          ...(decision.audit.orders === undefined ? {} : { orders: [...decision.audit.orders] })
        })
      }
      try {
        const result = await tool.call(args, context)
        if (decision.token !== undefined) {
          try {
            active.note({ token: decision.token })
          } catch (error) {
            options.log?.('post-pack-gate-note-failed', {
              tool: tool.name,
              message: error instanceof Error ? error.message : String(error)
            })
          }
        }
        return decision.token === undefined ? result : withCanonicalRef(result, decision.token.ref)
      } catch (error) {
        if (decision.token !== undefined) {
          try {
            active.note({ token: decision.token })
          } catch (noteError) {
            options.log?.('post-pack-gate-note-failed', {
              tool: tool.name,
              message: noteError instanceof Error ? noteError.message : String(noteError)
            })
          }
        }
        throw error
      }
    }
  }
}
