import { describe, expect, it } from 'vitest'

import { retireRemovedRoleBots, RETIRED_ROSTER_ROLES } from './bypassEmbedDsBotRetiredRoles.ts'

const ok = (body: unknown = { ok: true }): Response => new Response(JSON.stringify(body), { status: 200 })

type Call = { endpoint: string; payload: Record<string, unknown> }

const harness = (input: { responses?: (call: Call) => Response } = {}) => {
  const calls: Call[] = []
  const maps: Array<Readonly<Record<string, string>>> = []
  const deps = {
    bots: [
      { id: 'session-macro', name: '宏观事件分析师' },
      { id: 'session-news', name: '舆情分析师' },
      { id: 'session-brief', name: '每日简报编辑' },
      { id: 'session-rat', name: '子鼠 · 行情观察台' }
    ],
    rosterMap: {
      'macro-event-analyst': 'session-macro',
      'news-sentiment-analyst': 'session-news',
      'daily-brief-editor': 'session-brief',
      'zodiac-rat': 'session-rat'
    },
    post: async (endpoint: string, payload: Record<string, unknown>) => {
      const call = { endpoint, payload }
      calls.push(call)
      return input.responses?.(call) ?? ok()
    },
    onRosterMap: (map: Readonly<Record<string, string>>) => maps.push(map),
    sessionBytes: (id: string) => (id === 'session-macro' ? 1000 : 500),
    log: () => undefined
  }
  return { calls, maps, deps }
}

describe('退役角色：删 bot、留代码', () => {
  it('三条退役角色各自的 bot 被删，它们的映射键被去掉，生肖不受影响', async () => {
    const { calls, maps, deps } = harness()
    const outcome = await retireRemovedRoleBots(deps)

    expect(outcome.failed).toEqual([])
    expect(calls.map((call) => `${call.endpoint}:${String(call.payload.id)}`)).toEqual([
      'delete-bot:session-macro',
      'delete-bot:session-news',
      'delete-bot:session-brief'
    ])
    // 映射必须清干净：留着的话下次启动还会去删一只已经不存在的 bot。
    expect(maps.at(-1)).toEqual({ 'zodiac-rat': 'session-rat' })
    expect(outcome.removed.map((row) => row.id)).toEqual(RETIRED_ROSTER_ROLES.map((role) => role.id))
  })

  it('第二次启动不再发任何请求（幂等）', async () => {
    const { calls, deps } = harness()
    // 第二次的入参：映射里已经没有退役键，bot 列表里也没有那三只。
    const after = {
      ...deps,
      bots: [{ id: 'session-rat', name: '子鼠 · 行情观察台' }],
      rosterMap: { 'zodiac-rat': 'session-rat' }
    }
    const outcome = await retireRemovedRoleBots(after)

    expect(calls).toEqual([])
    expect(outcome.removed).toEqual([])
    expect(outcome.failed).toEqual([])
  })

  it('映射已失效（指向不存在的 id）时，按名字删掉真在的那只，且不为旧 id 白发请求', async () => {
    const { calls, maps, deps } = harness()
    const outcome = await retireRemovedRoleBots({
      ...deps,
      rosterMap: { 'macro-event-analyst': 'session-gone', 'zodiac-rat': 'session-rat' }
    })

    const deleted = calls.map((call) => String(call.payload.id))
    expect(deleted).not.toContain('session-gone')
    // 宏观那只真身的名字还在 → 照样删掉；其余两条按名字认。
    expect(deleted).toEqual(['session-macro', 'session-news', 'session-brief'])
    expect(outcome.removed.map((row) => row.id)).toEqual(RETIRED_ROSTER_ROLES.map((role) => role.id))
    expect(maps.at(-1)).toEqual({ 'zodiac-rat': 'session-rat' })
  })

  it('没有映射时按名字认（老存档里没登记的那几只也能删）', async () => {
    const { calls, deps } = harness()
    const outcome = await retireRemovedRoleBots({ ...deps, rosterMap: {} })

    expect(outcome.removed.map((row) => row.botId)).toEqual(['session-macro', 'session-news', 'session-brief'])
    expect(calls).toHaveLength(3)
  })

  it('鉴权被拒就停手（后面的不再删）', async () => {
    const { calls, deps } = harness({ responses: () => new Response('{}', { status: 401 }) })
    const outcome = await retireRemovedRoleBots(deps)

    expect(outcome.failure?.kind).toBe('auth-rejected')
    expect(calls).toHaveLength(1)
  })

  it('单条失败不拖全停，且把它的键也清掉（避免每次启动重试）', async () => {
    const { maps, deps } = harness({
      responses: (call) => (call.payload.id === 'session-macro'
        ? ok({ ok: false, error: { message: 'Unknown conversation' } })
        : ok())
    })
    const outcome = await retireRemovedRoleBots(deps)

    expect(outcome.failed.map((row) => row.id)).toEqual(['macro-event-analyst'])
    expect(outcome.removed.map((row) => row.id)).toEqual(['news-sentiment-analyst', 'daily-brief-editor'])
    expect(maps.at(-1)).toEqual({ 'zodiac-rat': 'session-rat' })
  })

  it('会话大小进报告：删掉的历史有多大要能算出来', async () => {
    const { deps } = harness()
    const outcome = await retireRemovedRoleBots(deps)
    expect(outcome.removed.find((row) => row.id === 'macro-event-analyst')?.sessionBytes).toBe(1000)
  })
})
