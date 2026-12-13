import { describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import { POST_GENERATION_EVENT_TYPE_ID, postGenerationNotificationOf, plainPhoneText } from './postGenerationNotifier'

/**
 * 「生成帖子」推送的守卫（用户与 Chief 2026-12-13，事件签署于 `a0e13c57a`）：
 * 1. 事件 id 用签署人落的常量；去重变量按批准表模板 `post-generation:{runAt}` 逐字给；
 * 2. 走独立命名空间 `test`，不吃真实通知的去重键；
 * 3. 文案交给平台按事件键渲染（标题里的【测试】在 i18n 表里），这里只给两个参数；
 * 4. 正文纯文本、不出现内部标识（itemId / requestKey）；
 * 5. 成功推稿子、失败推「卡在谁（第几棒）」。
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
  it('成功：事件常量、test 命名空间、去重变量按模板、正文是纯文本稿子', () => {
    const request = postGenerationNotificationOf({ run: runOf(), material, at: '2026-12-13T02:03:00.000Z' })
    expect(request.eventTypeId).toBe('market-intelligence.post-generation.result')
    expect(request.eventTypeId).toBe(POST_GENERATION_EVENT_TYPE_ID)
    expect(request.namespace).toBe('test')
    // 批准表模板是 post-generation:{runAt}：变量名一个都不能错，否则平台按 missing-dedupe-key 拒收。
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { runAt: '2026-12-13T02:03:00.000Z' } })
    expect(request.titleParams).toEqual({ title: 'BTC 算力创新高' })
    const body = String(request.bodyParams!.body)
    // 纯文本：Markdown 标记不出现；稿子正文在。
    expect(body).not.toMatch(/\*\*|^##|^---/m)
    expect(body).toContain('BTC 算力创新高')
    // 正文 = 稿子（第二棒）＋ 最后一棒（审稿）原文；绝不取第一棒的选题判断（2026-12-13 真机 bug）。
    expect(body).toBe('快讯稿\n\n标题 BTC 算力创新高\n\n正文第一段。\n\n审稿：发')
    expect(body).toContain('审稿：发')
    expect(body).not.toContain('选题判断')
    // 内部标识不上屏。
    expect(body).not.toContain('news-abc-123')
    expect(JSON.stringify(request.titleParams)).not.toContain('news-abc-123')
    // 正文里的「测试」说明与标题的【测试】由平台按事件键渲染，这里不再塞成品句子。
    expect(request.rendered).toBeUndefined()
  })

  it('失败：正文写卡在谁（第几棒），不出现内部标识', () => {
    const request = postGenerationNotificationOf({
      run: runOf({ ok: false, steps: [], detail: '卡在交接：青鳞 · 快讯 一直没开口', stuckAt: { who: '青鳞 · 快讯', step: '第 2 棒' } }),
      material,
      at: '2026-12-13T02:04:00.000Z'
    })
    const body = String(request.bodyParams!.body)
    expect(body).toContain('卡在 青鳞 · 快讯（第 2 棒）')
    expect(body).not.toContain('news-abc-123')
    expect(request.rendered).toBeUndefined()
  })

  it('纯文本清洗：井号标题、加粗、分隔线、引用都被去掉', () => {
    expect(plainPhoneText('## 标题\n**粗**\n---\n> 引用\n`行内`')).toBe('标题\n粗\n引用\n行内')
  })
})
