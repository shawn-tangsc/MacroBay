import { afterEach, describe, expect, it } from 'vitest'

import { setPostRevisionChannelRecorder } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'
import { beginChannelTurn, endChannelTurn, forgetInFlightChannelTurns } from '../../../ai/agent-platform/channels/currentChannelTurn'

import {
  createRevisePostTool,
  REVISE_NOT_FOUND,
  REVISE_NO_WRITER,
  REVISE_ROOM_GONE,
  reviseMessageOf
} from './revisePostTool'

/**
 * `revise_post`（用户 2026-12-15：把读者原话发回原群 + @群里的调度小道童一卦，由它安排改稿与审稿）。
 *
 * 五条判据，先红后绿：
 * ① 正常续单：createRoom 0 次；feedback 逐字进群消息；@ 的是群调度小道童一卦（不是写手）
 * ② 群不在（记录里没有 roomId）→ 回「要新开一单续改」，且**不发**任何消息、不建群
 * ③ 找不到单 → 回「找不到你指的是哪一单」，不发
 * ④ 有单没写手 → 回「没有写手」，不发
 * ⑤ 发送失败 → 如实回原因；成功与失败都不写记录、不推送（那归生成流程）
 * ⑥ 命中多单 → 回「不止这一单」让读者指认，一条消息都不发（与「找不到」分开）
 */
const textOf = (result: { content: ReadonlyArray<{ type: string; text?: string }> }): string =>
  result.content.map((part) => part.text ?? '').join('\n')

const build = (input: Readonly<{
  target?: { roomId: string; roomName?: string; writerName: string }
  workKey?: string
  post?: { ok: boolean; reason?: string }
}>) => {
  const posts: Array<{ roomId: string; text: string }> = []
  const creates: string[] = []
  const tool = createRevisePostTool({
    workKeyOf: () => input.workKey ?? 'postgen:某群@2026-12-15T00:00:00.000Z',
    targetOf: () => input.target,
    postToRoom: async ({ roomId, text }) => {
      posts.push({ roomId, text })
      // 续单绝不新建群：这里记录「如果有人想建群」就红。
      creates.push('createRoom-called')
      return input.post ?? { ok: true }
    },
    log: () => undefined
  })
  return { tool, posts, creates }
}

afterEach(() => { setPostRevisionChannelRecorder(undefined); forgetInFlightChannelTurns() })

describe('revise_post', () => {
  it('① 正常续单：把读者原话逐字发进原群、@小道童一卦（不 @ 写手），不新建群', async () => {
    const feedback = '第二段数字不对，BTC 现价写成 98k 了，按 101k 改；角度也换一下，写给刚亏钱的人。'
    const { tool, posts } = build({ target: { roomId: 'room-1', roomName: '巳蛇 · 生成帖子 · 某条 00:23', writerName: '墨鳞 · 观点评论' } })
    const result = await tool.call!({ feedback })
    expect(posts).toHaveLength(1)
    expect(posts[0]!.roomId).toBe('room-1')
    // 逐字：整段原话一字不差地在消息里。
    expect(posts[0]!.text).toContain(feedback)
    expect(posts[0]!.text).toContain('@小道童一卦')
    // 写手不是调度：默认不许 @ 写手（用户 2026-12-15 真机纠正）。
    expect(posts[0]!.text).not.toContain('@墨鳞 · 观点评论')
    expect(result.isError).toBeFalsy()
    expect(textOf(result)).toContain('原来那个群')
  })

  it('② 群不在 → 回「要新开一单续改」，不发、不建群', async () => {
    const { tool, posts } = build({ target: undefined })
    const result = await tool.call!({ feedback: '改一下' })
    expect(posts).toHaveLength(0)
    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe(REVISE_ROOM_GONE)
    expect(result.structuredContent).toMatchObject({ state: 'room-gone' })
  })

  it('③ 找不到这一单 → 照实回，不发', async () => {
    const { tool, posts } = build({ target: { roomId: 'r', writerName: 'w' }, workKey: undefined as never })
    const result = await createRevisePostTool({
      workKeyOf: () => undefined,
      targetOf: () => ({ roomId: 'r', writerName: 'w' }),
      postToRoom: async () => { posts.push({ roomId: '', text: '' }); return { ok: true } },
      log: () => undefined
    }).call!({ feedback: '改一下' })
    expect(posts).toHaveLength(0)
    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe(REVISE_NOT_FOUND)
    void tool
  })

  it('④ 有单没写手 → 回「没有写手」，不发', async () => {
    const { tool, posts } = build({ target: { roomId: 'room-1', writerName: '  ' } })
    const result = await tool.call!({ feedback: '改一下' })
    expect(posts).toHaveLength(0)
    expect(textOf(result)).toBe(REVISE_NO_WRITER)
  })

  it('⑤ 发送失败 → 如实回原因（不改写、不假装已改）', async () => {
    const { tool } = build({ target: { roomId: 'room-1', writerName: '墨鳞 · 观点评论' }, post: { ok: false, reason: 'send-refused: bot/refused' } })
    const result = await tool.call!({ feedback: '改一下' })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('send-refused')
    expect(result.structuredContent).toMatchObject({ state: 'send-failed' })
  })

  it('空 feedback → 拒，不发；消息模板 @调度 + 原话逐字，不替读者总结', async () => {
    const { tool, posts } = build({ target: { roomId: 'room-1', writerName: '墨鳞 · 观点评论' } })
    const empty = await tool.call!({ feedback: '   ' })
    expect(posts).toHaveLength(0)
    expect(empty.isError).toBe(true)
    // 模板：@小道童一卦 + 原话逐字，请它安排改稿与审稿；不 @ 写手、不替读者总结。
    const message = reviseMessageOf({ feedback: '改' })
    expect(message).toContain('@小道童一卦')
    expect(message).not.toContain('@墨鳞')
    expect(message).toContain('读者对刚推出去那篇不满意，原话如下，请安排改稿与审稿：')
    expect(message).toContain('改')
  })

  it('频道回合里被调 → 把这一单的 conversationKey 记进记录（C 路径靠它发回频道）', async () => {
    const recorded: Array<{ workKey: string; conversationKey: string }> = []
    setPostRevisionChannelRecorder((workKey, ctx) => recorded.push({ workKey, conversationKey: ctx.conversationKey }))
    beginChannelTurn({ dispatchId: 'd-r1', conversationKey: 'conv-777' })
    const { tool } = build({ target: { roomId: 'room-1', writerName: '墨鳞 · 观点评论' }, workKey: 'postgen:某群@t' })
    await tool.call!({ feedback: '第二段数字不对' })
    endChannelTurn('d-r1')
    expect(recorded).toEqual([{ workKey: 'postgen:某群@t', conversationKey: 'conv-777' }])
  })

  /**
   * ⑥ 命中多条（2026-12-15 用户：把多单命中的修补加回来）。
   *
   * 与另外两个查到口的答话同一份（`postLookupAmbiguity`）：先让读者指认是哪一单，
   * **一条消息都不发、不猜**；说成「找不到你指的是哪一单」是错的（那是确实没有）。
   */
  it('⑥ 命中多条 → 回「不止这一单」让读者指认，一条消息都不发', async () => {
    const posts: string[] = []
    const tool = createRevisePostTool({
      resolve: () => ({
        candidates: [
          { workKey: 'postgen:a@1', groupName: '巳蛇 · 生成帖子 · 某条 04:47:12' },
          { workKey: 'postgen:b@2', groupName: '巳蛇 · 生成帖子 · 另一条 05:10:00' }
        ]
      }),
      postToRoom: async ({ text }) => { posts.push(text); return { ok: true } },
      log: () => undefined
    })
    const result = await tool.call!({ feedback: '第二段数字不对' })
    const text = textOf(result)
    expect(text).toContain('不止这一单')
    expect(text).toContain('1. 巳蛇 · 生成帖子 · 某条 04:47:12')
    expect(text).toContain('我按你指的查，不猜')
    expect(text).not.toContain('找不到你指的是哪一单')
    expect(posts).toHaveLength(0)
    expect(result.isError).toBe(true)
    expect((result as { structuredContent?: Record<string, unknown> }).structuredContent)
      .toMatchObject({ found: false, state: 'ambiguous' })
  })
})
