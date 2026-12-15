// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { AnalysisEntryBadge } from './AnalysisEntryBadge'
import { analysisPosterBadgeForRun } from './analysisPosterBadges'
import { analysisZodiacBadgeImageOf } from './zodiacBadgeImages'

/**
 * 用户 2026-12-06 20:0x：「鸡、兔的头像可以给我换成 agent 的头像了，可以大一点」。
 *
 * 判据三条，缺一条就红：
 * 1. 酉鸡（盘口）、卯兔（日报）画**真图**，不画 emoji；
 * 2. 其余生肖仍画 emoji（这一笔只换用户点名的两枚，不擅自换全）；
 * 3. 徽记盒子 26px，且 `--mi-badge-box` **只有一处定义**（两处定义早晚分叉，半生效过一次）。
 */
const mounted: { root: ReturnType<typeof createRoot>; host: HTMLElement }[] = []

function render(runBadge: ReturnType<typeof analysisPosterBadgeForRun>): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(createElement(AnalysisEntryBadge, { runBadge })))
  mounted.push({ root, host })
  return host
}

afterEach(() => {
  for (const item of mounted.splice(0)) {
    act(() => item.root.unmount())
    item.host.remove()
  }
})

const badgeOf = (input: Parameters<typeof analysisPosterBadgeForRun>[0]) => analysisPosterBadgeForRun(input)

describe('时间轴徽记：有头像的画图，没头像的仍画 emoji', () => {
  it('draws the rooster photo for a session-slot run, not the emoji', () => {
    const host = render(badgeOf({ triggerKey: 'schedule.asia.open', moduleId: null }))
    const img = host.querySelector('.mi-analysis-timeline__badge > img')
    expect(img).not.toBeNull()
    expect(img!.getAttribute('src')).toBe(analysisZodiacBadgeImageOf('scheduledOpen'))
    // 不再画 emoji 字形（否则就是图与字并存，框里挤两层）。
    expect(host.querySelector('.mi-analysis-timeline__badge-glyph')).toBeNull()
    expect(host.querySelector('.mi-analysis-timeline__badge')!.getAttribute('data-shape')).toBe('square')
  })

  it('draws the rabbit photo for a daily-briefing row', () => {
    const host = render(badgeOf({ triggerKey: 'briefing.entry', moduleId: null }))
    const img = host.querySelector('.mi-analysis-timeline__badge > img')
    expect(img).not.toBeNull()
    expect(img!.getAttribute('src')).toBe(analysisZodiacBadgeImageOf('dailyBriefing'))
    expect(host.querySelector('.mi-analysis-timeline__badge-glyph')).toBeNull()
  })

  it('draws the photo for every zodiac, not just the two the user named first', () => {
    // 2026-12-06 20:3x：「帮我把 12 生肖殿的头像都换了」——十二枚都必须是图。
    for (const moduleId of ['market-state', 'news-sentiment', 'macro-calendar', 'etf-flows', 'open-interest', 'capital', 'funding-rate', 'fear-greed', 'ust-rates']) {
      const host = render(badgeOf({ moduleId }))
      const img = host.querySelector('.mi-analysis-timeline__badge > img')
      expect(img, moduleId).not.toBeNull()
      expect(img!.getAttribute('src'), moduleId).toBe(analysisZodiacBadgeImageOf(moduleId as never))
      expect(host.querySelector('.mi-analysis-timeline__badge-glyph'), moduleId).toBeNull()
    }
  })

  it('never puts a photo on a row whose zodiac could not be resolved', () => {
    // 同一个 key（scheduledOpen）但没带模块事实 → 判不出来（虚线圈、无生肖），**不许贴鸡脸**。
    const host = render(badgeOf({ triggerKey: 'something.else.entirely' }))
    const badge = host.querySelector('.mi-analysis-timeline__badge')!
    expect(badge.getAttribute('data-shape')).toBe('dashed')
    expect(badge.querySelector('img')).toBeNull()
    // 不配生肖的档不画任何生肖（字形是空的）：虚线本身就表达「判不出来」，不是「没有」。
    expect(badge.querySelector('.mi-analysis-timeline__badge-glyph')?.textContent ?? '').toBe('')
  })
})

describe('徽记盒子尺寸（界面设计 2026-12-06 签字：22 → 26）', () => {
  const read = (name: string) => readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence', name), 'utf8')

  it('defines --mi-badge-box in exactly one place, at 26px', () => {
    const tokens = read('analysisPosterBadges.css')
    const timeline = read('marketAnalysisWorkspace.css')
    const definitions = [...(tokens + timeline).matchAll(/--mi-badge-box:\s*(\d+)px/gu)]
    expect(definitions.map(match => match[1])).toEqual(['26'])
    expect(timeline).not.toMatch(/--mi-badge-box:\s*\d+px/u)
  })

  it('clips the photo into the box and keeps the ring and shape', () => {
    const timeline = read('marketAnalysisWorkspace.css')
    // 图铺满盒子、由盒子裁（图自己不切圆角），描边与形状分档一条没删。
    expect(timeline).toContain('.mi-analysis-timeline__badge > img { width: 100%; height: 100%; object-fit: cover; display: block; }')
    expect(timeline).toMatch(/\.mi-analysis-timeline__entry > \.mi-analysis-timeline__badge \{[^}]*overflow: hidden;/u)
    expect(timeline).toMatch(/\.mi-analysis-timeline__entry > \.mi-analysis-timeline__badge\[data-shape="square"\]/u)
    expect(timeline).toMatch(/\.mi-analysis-timeline__entry > \.mi-analysis-timeline__badge\[data-shape="dashed"\]/u)
  })
})
