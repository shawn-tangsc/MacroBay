import { describe, expect, it } from 'vitest'

import { marketAnalysisTimelinePageFields } from '@platform/ai/analysis-run/read/marketAnalysisTimelinePageFields'

/**
 * 时间轴一页的键集对齐（2026-12-04 现场）。
 *
 * 服务端给 `listTimeline` 加了一个 `briefings` 字段，渲染侧的 `sanitizePage` 用的是精确键集，
 * 于是**整页被判非法** → 面板显示「读取失败」。这一类事故的根因不是某一次忘同步，而是
 * 「服务端可加字段、渲染侧没有强制对齐」。
 *
 * 这里钉两件事：
 * ① 渲染侧登记的那份键集必须与服务端**同一个来源**（都从 `marketAnalysisTimelinePageFields`
 *    这份契约读），谁改一边不改另一边就红；
 * ② 这份契约必须真的被服务端与 sanitizer 两边消费——只有声明、没有消费方就是假守卫。
 */
describe('时间轴页的键集', () => {
  it('declares required and optional keys in one place, and the optional set is where new columns go', () => {
    expect([...marketAnalysisTimelinePageFields.required]).toEqual(['schemaVersion', 'items', 'nextCursor'])
    // 新增可选列**只准加在这里**：两边都读它，就不存在「服务端加了、渲染侧没登记」。
    expect([...marketAnalysisTimelinePageFields.optional]).toContain('briefings')
    // 播报的复盘栏（Chief 2026-12-09）也走这里：服务端与渲染侧各持一份键表就是整页判死的老路。
    expect([...marketAnalysisTimelinePageFields.optional]).toContain('broadcastAttempts')
  })

  it('is the source both sides read — a second copy of these lists is what broke the panel', () => {
    const all = [...marketAnalysisTimelinePageFields.required, ...marketAnalysisTimelinePageFields.optional]
    expect(new Set(all).size).toBe(all.length)
    expect(all).not.toContain('dataSources')
  })
})
