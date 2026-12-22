import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 用户 2026-12-23 真机：多空比 y 轴与 x 轴都在，但三条线不可见。
 * 根因是 `RATIO_SERIES_STYLE` 的 `var(--ratio-1|2|3)` 只定义在旧看板页 intelligence.css，
 * 新详情页 `.zd-root` 没定义，stroke 解析为空。这里锁住「复用旧图表的 CSS/模型引用的变量
 * 都能在详情页 `.zd-root` 或平台全局 token 解析」——改前 `--ratio-1/2/3` 会红。
 */
describe('戌狗详情页：复用旧图表变量解析', () => {
  const root = (relative: string): string => resolve(process.cwd(), relative)
  const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//gu, ' ')

  it('复用旧图表 CSS/模型引用的变量都能在 .zd-root 或平台全局 token 解析（含 --ratio-1/2/3）', () => {
    const definitionFiles = [
      'capabilities/derivatives/ui/cockpit/detail/dogDetail.css',
      'capabilities/derivatives/ui/cockpit/detail/dogDetailExtra.css',
      'capabilities/derivatives/ui/positioning/PositioningPanel.css',
      'capabilities/derivatives/ui/cockpit/cockpitDrawer.css',
      'platform/ui/tokens/tokens.css',
      'apps/desktop-shell/src/renderer/src/styles.css'
    ]
    const defined = new Set<string>()
    for (const file of definitionFiles) {
      for (const match of stripComments(readFileSync(root(file), 'utf8')).matchAll(/--([A-Za-z0-9_-]+)\s*:/gu)) {
        defined.add(match[1]!)
      }
    }
    const useFiles = [
      'capabilities/derivatives/ui/positioning/PositioningPanel.css',
      'capabilities/derivatives/ui/positioning/positioningRatioModel.ts',
      'capabilities/derivatives/ui/cockpit/cockpitDrawer.css'
    ]
    const missing: string[] = []
    for (const file of useFiles) {
      for (const match of stripComments(readFileSync(root(file), 'utf8')).matchAll(/var\(\s*--([A-Za-z0-9_-]+)\s*(,)?/gu)) {
        if (match[2] === undefined && !defined.has(match[1]!)) missing.push(`${file}: --${match[1]}`)
      }
    }
    expect(missing).toEqual([])
    const detail = readFileSync(root('capabilities/derivatives/ui/cockpit/detail/dogDetail.css'), 'utf8')
    for (const name of ['ratio-1', 'ratio-2', 'ratio-3']) {
      expect(detail, `--${name} 未在 .zd-root 定义`).toMatch(new RegExp(`--${name}\\s*:`, 'u'))
    }
  })
})
