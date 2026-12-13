/**
 * 按角色表同步 bot 的**显示名**（2026-12-14 真机：改名后判「成员不在宿主里」）。
 *
 * 根因：产品角色表（`agentRoles.ts` 的 title）与 `agent_entities.name` 是两份数据，
 * 初始化时把名字写进库之后，**再改名没人同步**——于是 `cordis.patch.yml` 里是新名
 * （「墨鳞 · 观点评论」）、库里还是旧名（「墨鳞 · 深度」），宿主拿旧名判成员，永远判不到。
 *
 * 边界（Chief 2026-12-14 定）：
 * ```
 * ① 只改 name 一个字段，其它列一个都不动（instructions／model／tools 归各自那条线管）；
 * ② 幂等：名字已经一致就原样返回同一个 state（调用方据此决定要不要写盘）；
 * ③ 只动注册表里有的 agentId，名单外的一律不碰（用户自建 bot、小道童都不受影响）。
 * ```
 * 这里只算「该变成什么样」，写盘仍由调用方走 `replaceAgentState`（唯一写入口）。
 */
import type { AgentStoreState } from '../store/agentStore'

export type DesiredAgentName = Readonly<{ id: string; name: string }>

/** 返回同一个 state 引用＝没有任何改动（调用方不必写盘）。 */
export function syncAgentNames(state: AgentStoreState, desired: readonly DesiredAgentName[]): AgentStoreState {
  const wanted = new Map(desired.filter((entry) => entry.id.trim() !== '' && entry.name.trim() !== '')
    .map((entry) => [entry.id.trim(), entry.name.trim()]))
  if (wanted.size === 0) return state
  let changed = false
  const agents = state.agents.map((agent) => {
    const name = wanted.get(agent.id)
    if (name === undefined || name === agent.name) return agent
    changed = true
    return { ...agent, name }
  })
  return changed ? { ...state, agents } : state
}

/** 启动时调一次：按角色表对齐 bot 名（只改名、幂等）；返回是否写过盘。 */
export async function syncDesiredProductAgentNames(input: Readonly<{
  desired: readonly DesiredAgentName[]
  getState: () => Promise<AgentStoreState>
  replaceState: (state: AgentStoreState) => Promise<unknown>
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): Promise<boolean> {
  const current = await input.getState()
  const next = syncAgentNames(current, input.desired)
  if (next === current) return false
  await input.replaceState(next)
  input.log?.('product-agent-names-synced', { agents: input.desired.length })
  return true
}
