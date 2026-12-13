import { describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import { POST_GENERATION_EVENT_TYPE_ID, postGenerationNotificationOf, plainPhoneText } from './postGenerationNotifier'

/**
 * 「生成帖子」推送的守卫（用户与 Chief 2026-12-13）：
 * 1. 标成测试：标题以「【测试】」开头（英文 [Test]），正文第一行说明未真正发布；
 * 2. 走独立命名空间 `test`，不吃真实通知的去重键；
 * 3. 正文纯文本：没有 ** ## --- 这类标记；
 * 4. 不出现内部标识（itemId / requestKey）；
 * 5. 一次生成一条：去重键 = 批准表模板 post-generated:{itemId}:{at} 的两个变量。
 */
const material = {
  itemId: 'news-abc-123',
  title: 'BTC 算力创新高',
  body: '正'.repeat(500),
  publishedAt: '2026-12-13T01:00:00.000Z',
  url: 'https://example.com/news-1'
}

const runOf = (overrides: Partial<GroupTaskRun> = {}): GroupTaskRun => {
  const lead = { id: 'b1', name: '白鳞 · 选题' }
  return Object.freeze({
    workKey: 'postgen:x',
    workflow: {
      workKeyPrefix: 'postgen', name: '巳蛇 · 生成帖子 · BTC 算力创新高', lead,
      members: [lead, { id: 'b2', name: '青鳞 · 快讯' }, { id: 'b3', name: '巳蛇 · 新闻编辑部' }],
      goal: '写帖', each: {}, push: 'never' as const
    },
    roomId: 'room-1',
    roomName: '巳蛇 · 生成帖子 · BTC 算力创新高',
    steps: [
      { at: '2026-12-13T02:00:00.000Z', actor: '白鳞 · 选题', data: '**选题判断**：值得写', ms: 1_000 },
      { at: '2026-12-13T02:01:00.000Z', actor: '青鳞 · 快讯', data: '## 快讯稿\n\n**标题** BTC 算力创新高\n\n---\n\n正文第一段。', ms: 60_000 },
      { at: '2026-12-13T02:02:00.000Z', actor: '巳蛇 · 新闻编辑部', data: '审稿：发', ms: 60_000 }
    ],
    ok: true,
    detail: '通过',
    seconds: 120,
    nudges: 0,
    stuckAt: null,
    ...overrides
  })
}

describe('生成帖子：推手机', () => {
  it('成功：标题带【测试】、正文是纯文本稿子、独立命名空间、去重变量齐', () => {
    const request = postGenerationNotificationOf({ run: runOf(), material, at: '2026-12-13T02:03:00.000Z' })
    expect(request.eventTypeId).toBe(POST_GENERATION_EVENT_TYPE_ID)
    expect(request.namespace).toBe('test')
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { itemId: 'news-abc-123', at: '2026-12-13T02:03:00.000Z' } })
    const zh = request.rendered!['zh-CN']!
    expect(zh.title).toBe('【测试】帖子已生成 · BTC 算力创新高')
    expect((request.rendered!['en-US']!).title).toBe('[Test] Post generated · BTC 算力创新高')
    // 纯文本：Markdown 标记不出现。
    expect(zh.body).not.toMatch(/\*\*|^##|^---/m)
    expect(zh.body).toContain('BTC 算力创新高')
    expect(zh.body).toContain('正文第一段')
    // 内部标识不上屏。
    expect(zh.title).not.toContain('news-abc-123')
    expect(zh.body).not.toContain('news-abc-123')
    expect(zh.body).toContain('未真正发布')
  })

  it('失败：标题带【测试】、正文写卡在谁（第几棒），不出现内部标识', () => {
    const request = postGenerationNotificationOf({
      run: runOf({ ok: false, steps: [], detail: '卡在交接：青鳞 · 快讯 一直没开口', stuckAt: { who: '青鳞 · 快讯', step: '第 2 棒' } }),
      material,
      at: '2026-12-13T02:04:00.000Z'
    })
    const zh = request.rendered!['zh-CN']!
    expect(zh.title).toBe('【测试】生成帖子失败 · BTC 算力创新高')
    expect(zh.body).toContain('卡在 青鳞 · 快讯（第 2 棒）')
    expect(zh.body).toContain('未真正发布')
    expect(zh.body).not.toContain('news-abc-123')
  })

  it('纯文本清洗：井号标题、加粗、分隔线、引用都被去掉', () => {
    expect(plainPhoneText('## 标题\n**粗**\n---\n> 引用\n`行内`')).toBe('标题\n粗\n引用\n行内')
  })
})
