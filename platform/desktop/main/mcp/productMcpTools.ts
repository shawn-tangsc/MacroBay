import type { McpServerTool, McpToolCallResult } from '../../../mcp/server'
import type { ProductAgentToolHandlerContext } from '../../../ai/agent-platform/productTools/productAgentToolBootstrapContracts'
import type { ProductAgentToolResolvedRegistration } from '../../../ai/agent-platform/productTools/productAgentToolSchemas'

/**
 * Owner: platform/desktop/main/mcp。
 *
 * 把**产品已经声明的只读工具**暴露成 MCP 工具，给旁路里的 chief 用。
 *
 * 为什么从产品工具表生成，而不是在平台里另写一份清单：
 *  - 产品工具表本身就是由产品的能力目录生成的（`toManifestRegistrations(capabilityCatalog)`），
 *    是那份唯一手写清单的一次投影。这里再抄一份，就会出现「目录改了、工具没改，且没有用例会红」。
 *  - 所以 `setProductMcpToolSource` 只接受**一个取数函数**：产品加一个只读能力，这里自动多一个工具。
 *
 * 三条硬约束（对应架构师那份契约）：
 * 1. **只读**：`readOnly !== true` 的一律不映射——改配置、触发采集、要凭据这些不进这一层。
 *    chief 是分析角色，不是操作员。
 * 2. **数据只走现有出口**：`call` 就是把参数交给产品自己的 handler，不重算、不拼 SQL、不读原始表。
 * 3. **原样透出**：失败不在这里吞、也不折成空数组——让错误冒到 MCP 服务端，由它变成
 *    `isError: true` + 原因码。「拿不到」永远不会被画成「没有数据」。
 */

/** 取数函数：返回产品侧已解析好的工具（声明 + 处理函数）。由组合根注入，平台不认识任何产品。 */
export type ProductMcpToolSource = () => readonly ProductAgentToolResolvedRegistration[]

let source: ProductMcpToolSource | null = null

/** 组合根注册取数函数；传 null 清除（用于测试或产品全部卸载后）。 */
export function setProductMcpToolSource(next: ProductMcpToolSource | null): void {
  source = next
}

export type ProductMcpToolOptions = {
  /** 调用上下文里的「谁在调」：MCP 这一侧的固定身份，不虚构出一个真会话。 */
  agentId?: string
  agentSessionId?: string
  /** 产品 handler 打的日志往哪去（调用方决定）；不传就丢掉。 */
  log?: (entry: { level: 'info' | 'warn' | 'error'; message: string }) => void
}

let callSeq = 0

/**
 * 当前可暴露的工具。**顺序稳定**（按工具名），这样 `tools/list` 每次一样，模型侧的 KV 前缀不抖。
 */
export function resolveProductMcpTools(options: ProductMcpToolOptions = {}): McpServerTool[] {
  if (source === null) return []
  const seen = new Set<string>()
  const tools: McpServerTool[] = []
  for (const registration of source()) {
    if (registration.readOnly !== true) continue
    // 两个产品声明同名工具时只留第一个：MCP 里同名就是同一个名字，覆盖会让行为随加载顺序变。
    if (seen.has(registration.toolName)) continue
    seen.add(registration.toolName)
    tools.push({
      name: registration.toolName,
      description: registration.description,
      inputSchema: registration.inputSchema,
      call: (input: unknown) => callRegistration(registration, input, options)
    })
  }
  return tools.sort((left, right) => left.name.localeCompare(right.name))
}

async function callRegistration(
  registration: ProductAgentToolResolvedRegistration,
  input: unknown,
  options: ProductMcpToolOptions
): Promise<McpToolCallResult> {
  callSeq += 1
  const context: ProductAgentToolHandlerContext = {
    toolCallId: `mcp-call-${callSeq}`,
    productId: registration.productId,
    toolName: registration.toolName,
    schemaVersion: registration.schemaVersion,
    agentId: options.agentId ?? 'bypass-embed',
    agentSessionId: options.agentSessionId ?? 'bypass-embed',
    signal: new AbortController().signal,
    log: async (entry) => options.log?.(entry)
  }
  const result = registration.timeoutMs === undefined
    ? await registration.handle(input ?? {}, context)
    : await withTimeout(
        registration.handle(input ?? {}, context),
        registration.timeoutMs,
        registration.toolName
      )
  return toMcpResult(result)
}

/** 结果原样转成 MCP 的两种投影：文本给人看，`structuredContent` 给程序读。**不改字段、不折空**。 */
function toMcpResult(result: unknown): McpToolCallResult {
  const structured = result !== null && typeof result === 'object' && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : undefined
  return {
    content: [{ type: 'text', text: JSON.stringify(result ?? null) }],
    ...(structured === undefined ? {} : { structuredContent: structured })
  }
}

/** 产品声明了超时就必须守住：挂住的读不该把一次工具调用拖到调用方 60 秒默认超时。 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, toolName: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`product-tool-timeout: ${toolName} ${timeoutMs}ms`) as Error & { code?: string }
          // 原因码给 MCP 服务端用：它会把 code 原样写进 failureCode，界面与日志都看得到。
          error.code = 'tool-timeout'
          reject(error)
        }, timeoutMs)
        timer.unref?.()
      })
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
