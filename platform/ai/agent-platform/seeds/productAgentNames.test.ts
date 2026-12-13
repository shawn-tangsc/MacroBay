/**
 * 角色改名同步的守卫（2026-12-14 真机：`agent_entities.name` 没跟着角色表改，宿主按旧名判成员）。
 *
 * 四条判据：
 * 1. 库里旧名 + 角色表新名 → 名换成新名；
 * 2. **只动 name**：description／instructions／model／orderKey 一个都不许变；
 * 3. 名单外的 agentId（用户自建、小道童）一律不碰；
 * 4. 幂等：第二次调用返回**同一个 state 引用**（调用方据此不写盘）。
 */
import { describe, expect, it } from 'vitest'

import { syncAgentNames } from './productAgentNames'

const agent = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'assistant',
  name,
  description: `描述 ${id}`,
  instructions: `人设 ${id}`,
  model: 'provider/model-x',
  mcps: [],
  disabledTools: [],
  orderKey: `order-${id}`,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra
})

const stateOf = (agents: readonly unknown[]) => ({ agents: [...agents], sessions: [], workspaces: [] } as never)

describe('按角色表同步 bot 显示名', () => {
  it('旧名 → 新名，且只动 name（其它字段一个不变）', () => {
    const before = agent('publish-writer-molin', '墨鳞 · 深度')
    const state = stateOf([before, agent('zodiac-snake', '巳蛇 · 新闻编辑部')])
    const next = syncAgentNames(state as never, [
      { id: 'publish-writer-molin', name: '墨鳞 · 观点评论' },
      { id: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }
    ]) as unknown as { agents: Array<Record<string, unknown>> }
    const renamed = next.agents[0]!
    expect(renamed.name).toBe('墨鳞 · 观点评论')
    // 只读 name：其余键逐一等于原值。
    const { name: _before, ...restBefore } = before
    const { name: _after, ...restAfter } = renamed as Record<string, unknown>
    expect(restAfter).toEqual(restBefore)
  })

  it('幂等：再同步一次返回同一个 state（调用方据此不写盘）', () => {
    const state = stateOf([agent('publish-writer-molin', '墨鳞 · 深度')])
    const once = syncAgentNames(state as never, [{ id: 'publish-writer-molin', name: '墨鳞 · 观点评论' }])
    expect(once).not.toBe(state)
    const twice = syncAgentNames(once as never, [{ id: 'publish-writer-molin', name: '墨鳞 · 观点评论' }])
    expect(twice).toBe(once)
  })

  it('名单外的 bot（用户自建、小道童）一律不碰', () => {
    const state = stateOf([agent('chief', '小道童'), agent('my-custom-bot', '我自己的 bot')])
    expect(syncAgentNames(state as never, [{ id: 'publish-writer-molin', name: '墨鳞 · 观点评论' }])).toBe(state)
  })

  it('空名单什么也不做（不把库里的名字洗成空）', () => {
    const state = stateOf([agent('publish-writer-molin', '墨鳞 · 观点评论')])
    expect(syncAgentNames(state as never, [])).toBe(state)
    expect(syncAgentNames(state as never, [{ id: 'x', name: '  ' }])).toBe(state)
  })
})
