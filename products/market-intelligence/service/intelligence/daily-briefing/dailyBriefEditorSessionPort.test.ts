import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PERIOD_ID } from '../../../contracts/dailyBriefing'
import { createDailyBriefSessionLinkStore } from './dailyBriefSessionLinks'
import { claimExistingBriefingSessions, DAILY_BRIEF_HISTORY_REF_MARKER } from './dailyBriefEditorSessionPort'

type FakeSession = { id: string; agentId: string; name: string; createdAt?: string; origin?: string; originGroup?: string; originRef?: string; originState?: 'current' | 'superseded'; messages?: unknown[] }

const deps = () => {
  const sessions = new Map<string, FakeSession>()
  const createSession = vi.fn(async (input: { agentId: string; name: string; origin?: string; originGroup?: string; originRef?: string }) => {
    const session: FakeSession = { id: `s-${sessions.size + 1}-${input.name}`, agentId: input.agentId, name: input.name }
    if (input.origin !== undefined) session.origin = input.origin
    if (input.originGroup !== undefined) session.originGroup = input.originGroup
    if (input.originRef !== undefined) session.originRef = input.originRef
    sessions.set(session.id, session)
    return session
  })
  const findAgentSessionByAutomationRef = vi.fn(async (agentId: string, originRef: string) => {
    for (const session of sessions.values()) {
      if (session.agentId === agentId && session.originRef === originRef) return session
    }
    return null
  })
  const updateAgentSession = vi.fn(async (id: string, patch: { origin?: string; originGroup?: string; originRef?: string }) => {
    const session = sessions.get(id)
    if (!session) throw new Error(`session not found: ${id}`)
    Object.assign(session, patch)
    return session
  })
  const update = vi.fn(async (id: string, patch: { name?: string }) => ({ id, name: patch.name ?? id }))
  const append = vi.fn(async () => [])
  return {
    links: createDailyBriefSessionLinkStore(':memory:'),
    createSession,
    findAgentSessionByAutomationRef,
    updateAgentSession,
    update,
    append,
    sessions,
    send: vi.fn(async () => ({ ok: true })),
    delete: vi.fn(async () => undefined),
    now: () => '2026-10-30T00:00:00.000Z'
  }
}

const edition = (locale: 'zh-CN' | 'en-US' = 'zh-CN', periodId = DEFAULT_PERIOD_ID) => ({ editionDate: '2026-10-30', periodId, locale, title: 'edition', agentId: 'daily-brief-editor' })


  it('skips links whose session is gone instead of aborting the whole migration', async () => {
    const d = deps()
    await d.links.put({ editionDate: '2026-11-09', periodId: DEFAULT_PERIOD_ID, locale: 'zh-CN', sessionId: 'deleted-session', state: 'running', createdAt: '2026-11-09T00:00:00.000Z', updatedAt: '2026-11-09T00:00:00.000Z' })
    const result = await claimExistingBriefingSessions({
      links: d.links,
      agentId: 'daily-brief-editor',
      findAgentSessionByAutomationRef: d.findAgentSessionByAutomationRef,
      updateAgentSession: d.updateAgentSession as never,
      getAgentSession: async (sessionId) => (d.sessions.has(sessionId) ? { id: sessionId } : null)
    })
    // 真实库里就有 4 条链接指向已删除的会话：跳过并计数，不能因此中断整趟迁移。
    expect(result).toEqual({ updated: 0, skipped: 0, missing: 1 })
  })
