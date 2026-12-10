/**
 * 能力项挂上之后**回读一次**（2026-12-10 真机：能力项写进去了，祖师爷的工具表里却没有 `ask_bot`）。
 *
 * 为什么单独成文件：`bypassEmbedAskBotCapability.ts` 有一条源码守卫——「不许出现 `for (const`」，
 * 防的是有人把「只赋给祖师爷」写成遍历所有 bot。下面解析 state 答案需要遍历一个 JSON，
 * 放在同一个文件里就会把那条守卫打红，而那条守卫必须保持有效。
 *
 * 三种结论必须分开，不许合并：
 *  - `attached`：这一项在 bot.capabilities 里（库/身上有没有）
 *  - `mount`：MCP 挂载到哪一步（ready / connecting / needs-approval / error / missing）
 *  - `unreadable`：读不到状态——**不许**把「读不到」写成「没挂上」
 */

export type CapabilityMount = 'ready' | 'connecting' | 'needs-approval' | 'error' | 'missing' | 'unreadable'

export type CapabilityReadback = Readonly<{ attached: boolean; mount: CapabilityMount; error?: string }>

type Post = (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>

export async function readBackCapability(post: Post, botId: string, name: string): Promise<CapabilityReadback> {
  const response = await post('state', {})
  if (response === null || !response.ok) return { attached: false, mount: 'unreadable' }
  const body = (await response.json().catch(() => null)) as unknown
  const found = findCapability(body, botId, name)
  if (found === null) return { attached: false, mount: 'unreadable' }
  const status = found.status
  return {
    attached: found.attached,
    mount: status === undefined ? 'missing' : status,
    ...(status === 'error' && found.error !== undefined ? { error: found.error } : {})
  }
}

/** 在 state 答案里找这只 bot 的能力与挂载状态（结构不写死：只在对象里按 id 命中）。 */
function findCapability(
  body: unknown,
  botId: string,
  name: string
): { attached: boolean; status?: 'ready' | 'connecting' | 'needs-approval' | 'error'; error?: string } | null {
  /** 两种信息在两个不同的位置（bots[] 与 capabilityStatuses），所以**各找一次**，不能命中一个就走。 */
  let attached: boolean | undefined
  let status: 'ready' | 'connecting' | 'needs-approval' | 'error' | undefined
  let error: string | undefined
  let sawBot = false
  const seen = new Set<unknown>()
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    const record = node as Record<string, unknown>
    if (record.id === botId && Array.isArray(record.capabilities)) {
      sawBot = true
      attached = (record.capabilities as unknown[]).includes(name)
    }
    const statuses = record.capabilityStatuses
    if (statuses !== null && typeof statuses === 'object') {
      const perBot = (statuses as Record<string, unknown>)[botId]
      if (perBot !== null && typeof perBot === 'object') {
        const entry = (perBot as Record<string, unknown>)[name]
        if (entry !== null && typeof entry === 'object') {
          const state = (entry as Record<string, unknown>).state
          if (state === 'ready' || state === 'connecting' || state === 'needs-approval' || state === 'error') status = state
          const reason = (entry as Record<string, unknown>).error
          if (typeof reason === 'string') error = reason
        }
      }
    }
    const values = Object.values(record)
    for (let index = 0; index < values.length; index += 1) walk(values[index])
  }
  walk(body)
  if (!sawBot) return null
  return {
    attached: attached === true,
    ...(status === undefined ? {} : { status }),
    ...(error === undefined ? {} : { error })
  }
}
