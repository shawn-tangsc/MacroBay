import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  POST_GENERATION_WORK_KEY_PREFIX,
  PostGenerationDetailContent,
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

  it('① running：只写进行中与过程话，不出现「卡住」「0 秒」', () => {
    const headline = postGenerationHeadlineOf({ ...payload, ok: false, seconds: 0, detail: '群已建好，已点名 白鳞 · 选题' }, 'running')
    expect(headline).toBe('进行中 · 群已建好，已点名 白鳞 · 选题')
    expect(headline).not.toContain('卡住')
    expect(headline).not.toContain('0 秒')
  })

  it('② failed：卡住 + 秒数 + 卡在 X（第 N 棒）', () => {
    const headline = postGenerationHeadlineOf({ ...payload, ok: false, detail: '卡在 青鳞 · 快讯（第 2 棒：没交稿）' }, 'failed')
    expect(headline).toBe('卡住 · 19 秒 · 卡在 青鳞 · 快讯（第 2 棒：没交稿）')
    expect(headline).toContain('第 2 棒')
  })

  it('③ succeeded：已完成 + 秒数', () => {
    expect(postGenerationHeadlineOf(payload, 'succeeded')).toBe('已完成 · 19 秒')
  })

  it('④ refused：已结论：不继续 + 理由（不当失败）', () => {
    expect(postGenerationHeadlineOf({ ...payload, ok: false, detail: '素材不够，不写' }, 'refused'))
      .toBe('已结论：不继续 · 素材不够，不写')
  })

  it('三棒各自一行：时刻 · 角色 · 用时，正文分段', () => {
    const steps = postGenerationStepsOf(payload)
    expect(steps).toHaveLength(2)
    expect(steps[0]!.head).toBe('2026-12-13T10:15:25.000Z · 白鳞 · 选题 · 3 秒')
    expect(steps[1]!.body).toContain('快讯稿正文')
  })

  it('素材组只给标题/域名/刊发时刻，内部 id 与完整链接不上屏', () => {
    const groups = postGenerationGroupsOf(payload)
    expect(groups.map((group) => group.title)).toEqual(['三棒', '素材', '手机送达'])
    const values = groups[1]!.rows.map((row) => row.value).join('|')
    expect(values).toContain('Ledger Says It Has Received Reports')
    expect(values).toContain('www.square.news')
    expect(values).not.toContain('https://')
    expect(values).not.toContain('news-abc-123')
    expect(sourceHostOf('not a url')).toBe('')
    expect(groups[2]!.rows).toEqual([{ label: '手机', value: '未送达' }])
  })
})

describe('空组与分层（§12.7 A / 用户 2026-12-13）', () => {
  it('手机送达无 channel：该组仍出现，且只有一行「暂无记录」', () => {
    const html = renderToStaticMarkup(
      <PostGenerationDetailContent emptyLabel="暂无记录" payload={{ ...payload, channel: undefined }} status="succeeded" />
    )
    expect(html).toContain('手机送达')
    expect(html).toContain('暂无记录')
    // 组内没有标签行（只有那一行中性文案）。
    expect(html).not.toContain('手机：')
  })

  it('delivered 状态下三棒与素材组照旧；结论行不因空 channel 变成失败', () => {
    const html = renderToStaticMarkup(
      <PostGenerationDetailContent emptyLabel="暂无记录" payload={{ ...payload, channel: undefined }} status="succeeded" />
    )
    expect(html).toContain('已完成 · 19 秒')
    expect(html).toContain('白鳞 · 选题')
    expect(html).toContain('www.square.news')
  })
})

describe('三棒成组（用户 2026-12-13）', () => {
  it('① 三棒样本 → 第一组叫「三棒」、三行，行内标签含时刻/角色/秒数、值含该棒原文', () => {
    const groups = postGenerationGroupsOf({
      ...payload,
      steps: [
        { at: '10:15:25', actor: '白鳞 · 选题', data: '选题判断：值得写。', ms: 3_000 },
        { at: '10:15:31', actor: '青鳞 · 快讯', data: '正文第一段。\n\n正文第二段。', ms: 6_100 },
        { at: '10:15:40', actor: '巳蛇 · 新闻编辑部', data: '结论：过', ms: 9_000 }
      ]
    })
    expect(groups[0]!.title).toBe('三棒')
    expect(groups[0]!.rows).toHaveLength(3)
    expect(groups[0]!.rows[0]!.label).toBe('10:15:25 · 白鳞 · 选题 · 3 秒')
    expect(groups[0]!.rows[1]!.value).toContain('正文第二段')
    expect(groups[0]!.rows[2]!.label).toContain('巳蛇 · 新闻编辑部')
  })

  it('② 零棒（失败且没有可认发言）→「三棒」组仍出现，组内一行「暂无记录」', () => {
    const html = renderToStaticMarkup(
      <PostGenerationDetailContent emptyLabel="暂无记录" payload={{ ...payload, steps: [] }} status="failed" />
    )
    expect(html).toContain('三棒')
    expect(html).toContain('暂无记录')
  })

  it('③ 三棒的值按行渲染（多行原文不糊成一坨）', () => {
    const html = renderToStaticMarkup(
      <PostGenerationDetailContent
        emptyLabel="暂无记录"
        payload={{ ...payload, steps: [{ at: '10:15:31', actor: '青鳞 · 快讯', data: '第一行\n第二行', ms: 6_100 }] }}
        status="succeeded"
      />
    )
    expect(html).toContain('第一行')
    expect(html).toContain('第二行')
    expect(html).toContain('<br/>')
  })
})
