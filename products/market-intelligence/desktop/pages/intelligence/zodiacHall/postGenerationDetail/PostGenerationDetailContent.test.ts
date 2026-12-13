import { describe, expect, it } from 'vitest'

import {
  POST_GENERATION_WORK_KEY_PREFIX,
  postGenerationGroupsOf,
  postGenerationHeadlineOf,
  postGenerationStepsOf,
  sourceHostOf
} from './PostGenerationDetailContent'

/**
 * 「生成帖子」详情内容（2026-12-13 真机后）：
 * 1. 只接 `postgen:` 的 workKey（两向：postgen 走新页、askbot 仍走发稿单）；
 * 2. 结论在最上面；三棒每棒「时刻 · 角色 · 用时」+ 原文分段；
 * 3. 素材只给标题/域名/刊发时刻，不给内部 id；
 * 4. 手机送达单独一组；空组由组件补「暂无记录」（这里只验数据形状）。
 */
const payload = {
  kind: 'post-generation',
  news: {
    itemId: 'news-abc-123',
    title: 'Ledger Says It Has Received Reports',
    url: 'https://www.square.news/news/1',
    publishedAt: '2026-12-13T10:15:00.000Z'
  },
  steps: [
    { at: '2026-12-13T10:15:25.000Z', actor: '白鳞 · 选题', data: '选题判断：值得写。', ms: 3_000 },
    { at: '2026-12-13T10:15:31.000Z', actor: '青鳞 · 快讯', data: `快讯稿正文：${'稿'.repeat(220)}`, ms: 6_100 }
  ],
  ok: true,
  detail: '通过',
  seconds: 19,
  channel: '未送达'
}

describe('生成帖子：详情内容', () => {
  it('前缀分派：postgen 走新页、askbot 不串', () => {
    expect(POST_GENERATION_WORK_KEY_PREFIX).toBe('postgen:')
    expect('postgen:巳蛇 · 生成帖子 · X@2026-12-13T10:15:22.548Z'.startsWith(POST_GENERATION_WORK_KEY_PREFIX)).toBe(true)
    expect('askbot:askbot-post-x'.startsWith(POST_GENERATION_WORK_KEY_PREFIX)).toBe(false)
    expect('selftest:测试'.startsWith(POST_GENERATION_WORK_KEY_PREFIX)).toBe(false)
  })

  it('结论在最上面：完成写「已完成 · N 秒」，卡住写卡点', () => {
    expect(postGenerationHeadlineOf(payload)).toBe('已完成 · 19 秒')
    expect(postGenerationHeadlineOf({ ...payload, ok: false, detail: '卡在 青鳞 · 快讯（第 2 棒：没交稿）' }))
      .toBe('卡住 · 19 秒 · 卡在 青鳞 · 快讯（第 2 棒：没交稿）')
  })

  it('三棒各自一行：时刻 · 角色 · 用时，正文分段', () => {
    const steps = postGenerationStepsOf(payload)
    expect(steps).toHaveLength(2)
    expect(steps[0]!.head).toBe('2026-12-13T10:15:25.000Z · 白鳞 · 选题 · 3 秒')
    expect(steps[1]!.body).toContain('快讯稿正文')
  })

  it('素材组只给标题/域名/刊发时刻，内部 id 与完整链接不上屏', () => {
    const groups = postGenerationGroupsOf(payload, '暂无记录')
    expect(groups.map((group) => group.title)).toEqual(['素材', '手机送达'])
    const values = groups[0]!.rows.map((row) => row.value).join('|')
    expect(values).toContain('Ledger Says It Has Received Reports')
    expect(values).toContain('www.square.news')
    expect(values).not.toContain('https://')
    expect(values).not.toContain('news-abc-123')
    expect(sourceHostOf('not a url')).toBe('')
    expect(groups[1]!.rows).toEqual([{ label: '手机', value: '未送达' }])
  })
})
