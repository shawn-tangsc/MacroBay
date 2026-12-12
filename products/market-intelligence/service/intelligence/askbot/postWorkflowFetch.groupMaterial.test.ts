import { describe, expect, it } from 'vitest'

import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'
import type { GroupTailResult } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupRead'

import { pollForDraft } from './postWorkflowFetch'

const RELAY_DRAFT = [
  '<稿>',
  '标题：这条新闻对持币的人意味着什么',
  '正文第一段说清这件事到底怎么发生、影响谁的钱，读者读完知道自己该等还是该动，不再靠感觉。',
  '正文第二段补条件与失效点，给出一条可核的读数与时点，最后把话交回读者手里。',
  '</稿>'
].join('\n')

const base = (overrides: Record<string, unknown>) => ({
  groupName: '发稿·x',
  requestKey: 'post-x',
  askOther: async (): Promise<AskOtherResult> => ({ ok: true, text: 'WAIT', status: 'ok' }),
  withDeadline: async (work: Promise<AskOtherResult>) => work,
  waitMs: async () => undefined,
  intervalMs: 0,
  maxAttempts: 1,
  extraAttempts: 0,
  quotaWaitMs: 0,
  overBudget: () => false,
  now: () => 1_000,
  onPoll: () => undefined,
  ...overrides
})

const okTail = (lines: readonly string[]): ((input: { ref: unknown; limit?: number }) => Promise<GroupTailResult>) =>
  async () => ({ ok: true, roomId: 'room-1', roomName: '发稿·x', lines: lines.map((text, index) => ({ seq: index + 1, who: '', at: 1_000, text, kind: 'bot' as const })) })

describe('轮询取稿：先读群原文，宿主那一问只是闹钟（2026-12-13）', () => {
  it('原文里已经认出整篇稿 → 直接用原文，一次都不问宿主', async () => {
    let asked = 0
    const fetched = await pollForDraft(base({
      readGroupTail: okTail(RELAY_DRAFT.split('\n')),
      askOther: async () => { asked += 1; return { ok: true, text: 'WAIT', status: 'ok' } }
    }) as never)
    expect(asked).toBe(0)
    expect(fetched.draft).toContain('正文第一段')
    expect(fetched.material).toBe('group')
    expect(fetched.groupRead).toEqual({ kind: 'ok', lines: 5 })
  })

  it('第一次读到群 id → 回填一次', async () => {
    const ids: string[] = []
    await pollForDraft(base({
      readGroupTail: okTail(['青鳞 · 快讯 · 交了正文']),
      onGroupRoomId: (roomId: string) => ids.push(roomId)
    }) as never)
    expect(ids).toEqual(['room-1'])
  })

  it('群读不到 → 退回问宿主转述，kind 原样记下来（读不到 ≠ 没交）', async () => {
    const fetched = await pollForDraft(base({
      readGroupTail: async () => ({ ok: false, kind: 'child-not-running' }),
      askOther: async () => ({ ok: true, text: RELAY_DRAFT, status: 'ok' })
    }) as never)
    expect(fetched.draft).toContain('正文第一段')
    expect(fetched.material).toBe('relay')
    expect(fetched.groupRead.kind).toBe('child-not-running')
  })

  it('群里零条 → material=none、kind=empty（确实没交）', async () => {
    const fetched = await pollForDraft(base({
      readGroupTail: okTail([]),
      askOther: async () => ({ ok: true, text: 'WAIT', status: 'ok' })
    }) as never)
    expect(fetched.material).toBe('none')
    expect(fetched.groupRead.kind).toBe('empty')
    expect(fetched.draft).toBeUndefined()
  })

  it('有发言但认不出稿 → material=relay（交了但没认出，不是没交）', async () => {
    const fetched = await pollForDraft(base({
      readGroupTail: okTail(['青鳞 · 快讯 · 我先写个开头，还没写完']),
      askOther: async () => ({ ok: true, text: 'WAIT', status: 'ok' })
    }) as never)
    expect(fetched.material).toBe('relay')
    expect(fetched.groupRead).toEqual({ kind: 'ok', lines: 1 })
  })
})
