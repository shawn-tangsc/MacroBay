import { describe, expect, it } from 'vitest'

import { resetProductBotSessions, type SessionResetDeps, type SessionResetPost } from './bypassEmbedDsBotSessionReset'
import type { DsBotRosterPlan } from './bypassEmbedDsBotRoster'

const plan = (id: string, name: string): DsBotRosterPlan => ({
  id,
  name,
  role: `${name} 的职责`,
  color: 'violet',
  shape: 'kitty',
  model: 'deepseek/deepseek-chat',
  instructions: `${name} 的人设`
})

const ok = (body: unknown = { ok: true }): Response => new Response(JSON.stringify(body), { status: 200 })
const status = (code: number): Response => new Response('{}', { status: code })

type Call = { endpoint: string; payload: Record<string, unknown> }

const harness = (input: {
  responses?: (call: Call) => Response
  sessionIds?: Record<string, boolean>
}) => {
  const calls: Call[] = []
  const post: SessionResetPost = async (endpoint, payload) => {
    const call = { endpoint, payload }
    calls.push(call)
    return input.responses?.(call) ?? ok(endpoint === 'create-bot' ? { ok: true, value: { id: 'session-new' } } : { ok: true })
  }
  const maps: Array<Readonly<Record<string, string>>> = []
  const deps: SessionResetDeps = {
    plans: [plan('zodiac-monkey', '申猴 · 重点舆情'), plan('zodiac-rat', '子鼠 · 市场状态')],
    bots: [
      { id: 'session-old-monkey', name: '申猴 · 重点舆情', avatarImage: 'data:image/jpeg;base64,AAA' },
      { id: 'session-old-rat', name: '子鼠 · 小名' },
      // 不在 plans 里：Main Bot 与频道 bot，一只都不许碰。
      { id: 'session-chief', name: '小道童一卦' },
      { id: 'session-channel', name: '祖师爷' }
    ],
    rosterMap: { 'zodiac-monkey': 'session-old-monkey', 'zodiac-rat': 'session-old-rat' },
    post,
    sessionExists: (botId) => input.sessionIds?.[botId] ?? true,
    onRosterMap: (map) => maps.push(map),
    log: () => undefined
  }
  return { calls, maps, deps }
}

describe('启动时重置产品 bot 的会话', () => {
  it('每只产品 bot 都删掉重建成新会话，且不碰清单外的 bot', async () => {
    const { calls, maps, deps } = harness({})
    const outcome = await resetProductBotSessions(deps)

    expect(outcome.failed).toEqual([])
    expect(outcome.reset.map((row) => row.id)).toEqual(['zodiac-monkey', 'zodiac-rat'])

    const deleted = calls.filter((call) => call.endpoint === 'delete-bot').map((call) => call.payload.id)
    expect(deleted).toEqual(['session-old-monkey', 'session-old-rat'])

    // 清单外的 bot 一条请求都不该有：这是「只清产品 agent」的判据。
    expect(deleted).not.toContain('session-chief')
    expect(deleted).not.toContain('session-channel')

    // 新会话 = 新 bot id，映射必须跟着换，否则下一轮 roster 会以为它不存在又建一只。
    expect(maps.at(-1)).toMatchObject({ 'zodiac-monkey': 'session-new', 'zodiac-rat': 'session-new' })
  })

  it('读者改过的名字与头像照旧带走，不被预置值覆盖', async () => {
    const { calls, deps } = harness({})
    await resetProductBotSessions(deps)

    const created = calls.filter((call) => call.endpoint === 'create-bot')
    // 读者把子鼠改了名：重建必须沿用「子鼠 · 小名」，不能变回预置名。
    expect(created[1]?.payload.name).toBe('子鼠 · 小名')
    expect(created[0]?.payload.name).toBe('申猴 · 重点舆情')

    // 有图片头像的那只在重建后要写回同一张图。
    const avatarWrites = calls.filter((call) => call.endpoint === 'update-bot')
    expect(avatarWrites).toHaveLength(1)
    expect(avatarWrites[0]?.payload).toMatchObject({ avatar: { image: 'data:image/jpeg;base64,AAA' } })
  })

  it('鉴权被拒就整体停手，后面的角色一条请求都不发', async () => {
    const { calls, deps } = harness({ responses: (call) => (call.endpoint === 'delete-bot' ? status(401) : ok()) })
    const outcome = await resetProductBotSessions(deps)

    expect(outcome.failure?.kind).toBe('auth-rejected')
    expect(calls).toHaveLength(1)
    expect(outcome.reset).toEqual([])
  })

  it('单条失败不拖全停：一只删不掉，另一只照清', async () => {
    const { deps } = harness({
      responses: (call) => {
        if (call.endpoint === 'delete-bot' && call.payload.id === 'session-old-monkey') {
          return ok({ ok: false, error: { message: 'refused' } })
        }
        return ok(call.endpoint === 'create-bot' ? { ok: true, value: { id: 'session-new-rat' } } : { ok: true })
      }
    })
    const outcome = await resetProductBotSessions(deps)

    expect(outcome.failed.map((row) => row.id)).toEqual(['zodiac-monkey'])
    expect(outcome.reset.map((row) => row.id)).toEqual(['zodiac-rat'])
  })

  it('建出来却没有会话目录 = 假货，记 session-missing 且不写映射', async () => {
    const { maps, deps } = harness({ sessionIds: { 'session-new': false } })
    const outcome = await resetProductBotSessions(deps)

    expect(outcome.failed.every((row) => row.kind === 'session-missing')).toBe(true)
    expect(outcome.reset).toEqual([])
    // 映射不许被写成那只没有会话的 bot：写了的话 roster 会以为它已经就位，永远不补建。
    expect(maps.at(-1)?.['zodiac-monkey']).toBeUndefined()
  })

  it('还没有这只 bot 时不清也不报错，只留一条事实日志', async () => {
    const { calls, deps } = harness({})
    const outcome = await resetProductBotSessions({ ...deps, bots: [] })

    expect(outcome.reset).toEqual([])
    expect(outcome.failed).toEqual([])
    expect(calls).toEqual([])
  })
})
