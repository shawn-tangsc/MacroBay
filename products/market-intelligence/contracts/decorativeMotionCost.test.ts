import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 装饰动效的成本守卫（2026-12-09 真机卡顿之后立的）。
 *
 * 用户报「进数字货币市场后每个模块加载明显变慢、滚动慢几秒」。架构师实测：GPU 进程持续 43–45%，
 * 主因是**同一个元素上既常驻动画、又做 blur/mask**——每帧都要重新栅格化。
 *
 * 判据取「常驻 × 重栅格化」这个交叉，不是「谁都不许写动画」：
 * - `infinite`（常驻）与 `filter: blur(`/`mask-image`（每帧重建图层）出现在**同一条规则**里 → 红；
 * - 一次性动画（`1` 次、播完停住）不红：它只在那一下付代价；
 * - `prefers-reduced-motion` 里写 `none` 的空规则也不红。
 *
 * 这条是「屏幕空闲时不该有东西在转」的机器版本；像素差那三条要真机截图，归用户验。
 */
const CSS_ROOT = 'products/market-intelligence/desktop'

function cssFiles(root: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) found.push(...cssFiles(path))
    else if (entry.name.endsWith('.css')) found.push(path)
  }
  return found
}

/** 把样式表拆成「选择器 → 声明体」。只用于这条守卫，不追求解析器完备。 */
function rulesOf(css: string): readonly Readonly<{ selector: string; body: string }>[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//gu, '')
  const rules: { selector: string; body: string }[] = []
  const pattern = /([^{}]+)\{([^{}]*)\}/gu
  let match: RegExpExecArray | null
  while ((match = pattern.exec(stripped)) !== null) {
    rules.push({ selector: match[1]!.trim().split('\n').map(line => line.trim()).join(' '), body: match[2]! })
  }
  return rules
}

describe('常驻动画不许和 blur/mask 落在同一条规则上', () => {
  it('没有一条规则同时写着 infinite 与 filter: blur( / mask-image', () => {
    const offenders: string[] = []
    for (const file of cssFiles(CSS_ROOT)) {
      for (const rule of rulesOf(readFileSync(file, 'utf8'))) {
        if (!/\binfinite\b/u.test(rule.body)) continue
        if (/filter:\s*blur\(/u.test(rule.body) || /mask-image\s*:/u.test(rule.body)) {
          offenders.push(`${file.replace(`${CSS_ROOT}/`, '')} → ${rule.selector}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
