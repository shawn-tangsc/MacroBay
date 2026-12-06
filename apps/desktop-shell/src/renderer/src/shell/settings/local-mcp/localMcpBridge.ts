/**
 * 设置 → 本机 MCP 与主进程之间的**唯一**一层。
 *
 * 三条约束（都来自这一轮的具体事实，不是风格）：
 *
 * 1. **桥可以不存在，而且现在就可能不存在**。IPC 三条
 *    （`platform:local-mcp-status` / `-set-enabled` / `-reset-token`）由打包线接线，
 *    接线那笔落地之前，`window.platform.localMcp` 是 undefined。页面必须能区分
 *    「能力没接」与「读失败」——前者不给动作（重试永远同一个结果），后者给重试。
 *    所以这里**不抛错、不塞默认值**，先判桥在不在。
 * 2. **返回形状由主进程定，页面按字段判**。IPC 过进程边界后是 unknown，这里做一次归一：
 *    认不出的形状按「读不出」处理，不拿半份数据冒充现状。
 * 3. **令牌只在这层过一手**，页面自己不做任何日志与持久化（用户口径：不落日志）。
 */
export type LocalMcpStatus = {
  enabled: boolean
  running: boolean
  /**
   * 配置地址，**与是否在监听无关**（`d2e275915` 起后端保证一直给）：
   * 关着的时候读者也要能先把地址抄进客户端，所以它不再是「有没有在听」的信号。
   * 「在不在听」只看 `running`。
   */
  url: string
  token: string
  toolCount: number
  lastError: string | null
}

export type LocalMcpBridge = {
  /** 名字照 preload 的 `namespaces/localMcp.ts`：`status`，不是 `getStatus`。 */
  status: () => Promise<unknown>
  setEnabled: (enabled: boolean) => Promise<unknown>
  resetToken: () => Promise<unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 认不出的形状回 null：调用方把它当「读不出」，不当成一份空状态。 */
export function normalizeLocalMcpStatus(value: unknown): LocalMcpStatus | null {
  if (!isRecord(value)) return null
  const { enabled, running, toolCount } = value
  if (typeof enabled !== 'boolean' || typeof running !== 'boolean' || typeof toolCount !== 'number') return null
  const url = value.url
  const token = value.token
  const lastError = value.lastError
  // 地址是必需项：拿不到就不拿半份现状去画界面（页面那一格没有「没有地址」这一档）。
  if (typeof url !== 'string' || url.length === 0) return null
  return {
    enabled,
    running,
    url,
    token: typeof token === 'string' ? token : '',
    toolCount,
    lastError: typeof lastError === 'string' && lastError.length > 0 ? lastError : null
  }
}

/**
 * 取桥。**三条方法必须都在**才算「有桥」：缺一条时开关或重置按钮会点成哑的，
 * 那正是「假控件」，所以宁可整块按「能力没接」画。
 */
export function readLocalMcpBridge(): LocalMcpBridge | null {
  const candidate = (window as unknown as { platform?: { localMcp?: unknown } }).platform?.localMcp
  if (!isRecord(candidate)) return null
  const { status, setEnabled, resetToken } = candidate
  if (typeof status !== 'function' || typeof setEnabled !== 'function' || typeof resetToken !== 'function') {
    return null
  }
  return {
    status: () => (status as () => Promise<unknown>).call(candidate),
    setEnabled: (enabled: boolean) => (setEnabled as (value: boolean) => Promise<unknown>).call(candidate, enabled),
    resetToken: () => (resetToken as () => Promise<unknown>).call(candidate)
  }
}