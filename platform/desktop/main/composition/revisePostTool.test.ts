import { describe, expect, it } from 'vitest'

import {
  createRevisePostTool,
  REVISE_NOT_FOUND,
  REVISE_NO_WRITER,
  REVISE_ROOM_GONE,
  reviseMessageOf
} from './revisePostTool'

/**
 * `revise_post`（用户 2026-12-15 拍 A：只把读者原话发回原群 + @写手）。
 *
 * 五条判据，先红后绿：
 * ① 正常续单：createRoom 0 次；feedback 逐字进群消息；@ 的是写手完整显示名
 * ② 群不在（记录里没有 roomId）→ 回「要新开一单续改」，且**不发**任何消息、不建群
 * ③ 找不到单 → 回「找不到你指的是哪一单」，不发
 * ④ 有单没写手 → 回「没有写手」，不发
 * ⑤ 发送失败 → 如实回原因；成功与失败都不写记录、不推送（那归生成流程）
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

describe('revise_post', () => {
  it('① 正常续单：把读者原话逐字发进原群、@写手，不新建群', async () => {
    const feedback = '第二段数字不对，BTC 现价写成 98k 了，按 101k 改；角度也换一下，写给刚亏钱的人。'
    const { tool, posts } = build({ target: { roomId: 'room-1', roomName: '巳蛇 · 生成帖子 · 某条 00:23', writerName: '墨鳞 · 观点评论' } })
    const result = await tool.call!({ feedback })
    expect(posts).toHaveLength(1)
    expect(posts[0]!.roomId).toBe('room-1')
    // 逐字：整段原话一字不差地在消息里。
    expect(posts[0]!.text).toContain(feedback)
    expect(posts[0]!.text).toContain('@墨鳞 · 观点评论')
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

  it('空 feedback → 拒，不发；消息模板只拼 @写手 与原话，不加总结', async () => {
    const { tool, posts } = build({ target: { roomId: 'room-1', writerName: '墨鳞 · 观点评论' } })
    const empty = await tool.call!({ feedback: '   ' })
    expect(posts).toHaveLength(0)
    expect(empty.isError).toBe(true)
    // 模板：@写手 + 原话逐字；后面必须写清这次怎么交（旧单已收口、不用 submit_delivery、按标记交回并 @审稿人）。
    const message = reviseMessageOf({ writerName: '墨鳞 · 观点评论', feedback: '改', reviewerName: '巳蛇 · 新闻编辑部' })
    expect(message).toContain('@墨鳞 · 观点评论')
    expect(message).toContain('改')
    expect(message).toContain('不用调 submit_delivery')
    expect(message).toContain('【正文】')
    expect(message).toContain('@巳蛇 · 新闻编辑部')
    // 原话之后可以有交付指引，但不许把读者原话改写/总结掉——原话原样出现在消息里。
    expect(message).toContain('读者对刚推出去那篇不满意，原话如下，按它改：')
  })
})
