import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 冷却到点恢复的定时器：**一次定时**，不是每秒一跳（2026-12-09 真机）。
 *
 * 真机报「进数字货币市场后每个模块加载明显变慢、滚动慢几秒」。这一处不是视觉问题，是
 * 「1 秒 `setInterval` 每跳一次就 `setNowMs`，整块卡片的 subtree 跟着重渲染一次」。
 * 这条守卫钉的是结构：这个 hook 里不许再出现 `setInterval`，且必须监听页面可见性——
 * 否则下次有人为了「到点自动恢复」又加回每秒一跳，行为看着对、卡顿原样回来。
 */
const SOURCE = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/positioning/usePositioningReadings.ts'),
  'utf8'
)

describe('冷却恢复的定时器不是空转', () => {
  it('用一次定时到冷却结束，不用每秒一跳的 setInterval', () => {
    expect(SOURCE).not.toContain('setInterval(')
    expect(SOURCE).toContain('setTimeout(')
  })

  it('页面不可见时不空转：监听 visibilitychange，回到前台再对一次表', () => {
    expect(SOURCE).toContain('visibilitychange')
    expect(SOURCE).toContain("document.visibilityState !== 'visible'")
  })
})
