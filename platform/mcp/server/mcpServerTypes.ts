/**
 * 观潮这侧的 MCP 服务端契约（只读）。
 *
 * 为什么自己实现而不用 `@modelcontextprotocol/sdk`：那个包在仓里只是 `@anthropic-ai/claude-agent-sdk`
 * 的 **peer 依赖**，没有任何 workspace 声明它（`pnpm-lock` 的 importers 里查不到）。直接 import 就是
 * 幽灵依赖；为一个「三个方法」的服务端去新增依赖也不划算。这里只实现官方规范里最小的一组：
 * `initialize` / `tools/list` / `tools/call` / `ping`，加 `notifications/*` 的 202 应答。
 *
 * 传输选 **回环 HTTP**（不是 stdio）：数据在观潮主进程里，stdio 意味着另起一个进程重新打开库，
 * 那就会绕开现有出口、也会和主进程抢写。回环 HTTP 让工具调用留在同一个进程里，数据只走现有
 * store/service；端口由系统分配（0），只绑 127.0.0.1，令牌每次启动随机、只在内存里。
 */

export type McpToolTextContent = { type: 'text'; text: string }
/** MCP 图片内容块（用户 2026-12-14）：DSH 侧按当前模型是否声明图片输入决定放行或投影成不可用说明。 */
export type McpToolImageContent = { type: 'image'; data: string; mimeType: string }
export type McpToolContent = McpToolTextContent | McpToolImageContent

export type McpToolCallResult = {
  content: McpToolContent[]
  /** 结构化结果：调用方（DSH）能直接读，不用解 text。 */
  structuredContent?: Record<string, unknown>
  /** 失败标记：MCP 约定 `isError: true` 表示「这次调用失败了」，不是「结果为空」。 */
  isError?: boolean
}

/**
 * 一次工具调用的请求上下文（2026-12-25）：MCP 协议本身不带调用方身份，
 * 调用方可在 HTTP 请求头 `x-macrobay-caller` 里带一个标识（角色键 / botId）。
 * 没带就是共享连接上的匿名调用；平台不猜。
 */
export type McpToolCallContext = {
  caller?: string
}

export type McpServerTool = {
  /** 工具名：业务名，全小写加下划线，不出现内部缩写。 */
  name: string
  description: string
  /** JSON Schema；直接转给调用方，由它约束模型输入。 */
  inputSchema: Record<string, unknown>
  call: (input: unknown, context?: McpToolCallContext) => Promise<McpToolCallResult>
}

export type McpServerInfo = {
  name: string
  version: string
}

/**
 * 连接观察点的事件：只描述「收到了哪种请求」，不携带请求内容与令牌。
 *
 * 用途是具名诊断——旁路那侧要能区分「服务没起」「令牌不对」「握不上」，
 * 而这三者在子进程那侧只表现为「工具不见了」。
 */
export type McpHttpServerEvent =
  | { kind: 'unauthorized' }
  | { kind: 'initialize' }
  /** `names`：这次列出来的工具名（只记名字，不记参数）；排障时一眼看出少了谁。 */
  | { kind: 'tools-listed'; count: number; names?: readonly string[] }
  /** 客户端真的调了某把工具：这是「工具在它手里」的最直接证据（比工具表更硬）。 */
  | { kind: 'tool-called'; name: string }
