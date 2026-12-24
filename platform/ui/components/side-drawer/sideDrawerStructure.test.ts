import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 侧抽屉壳的样式前提（ratchet，不是行为红证：vitest 不处理 CSS，`getComputedStyle` 在 happy-dom 里
 * 读不到样式表里的值；真正的行为证据是真机上的宽度、遮罩与关闭键）。
 *
 * 四条，每条都对应一次真机事故：
 *
 * 1. **宽度声明在抽屉自己身上。** 变量若写在布局祖先上，portal 到 body 的那一档祖先链里没有它，
 *    `min(var(--side-drawer-width), 100%)` 整条失效，固定定位退成内容宽 → 抽屉铺满。
 * 2. **overlay 档必须 `no-drag`。** 拖拽区按几何矩形算，不看 z-index 与 DOM；这层铺满窗高，
 *    标题栏压进顶部拖拽带，没有它时关闭键看得见、点不动。
 * 3. **层序数字只有一处**（`platform/ui/tokens/tokens.css` 的两个 `--layer-side-drawer*`）：
 *    各写一个 z 就会各自漂移。
 * 4. **时长走 token**（`--motion-enter`，reduced-motion 下为 0），不写字面量。
 */
const css = readFileSync(resolve(process.cwd(), 'platform/ui/components/side-drawer/sideDrawer.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//gu, '')
const tokens = readFileSync(resolve(process.cwd(), 'platform/ui/tokens/tokens.css'), 'utf8')

const rules = (source: string): readonly Readonly<{ selector: string; body: string }>[] =>
  [...source.matchAll(/([^{}]+)\{([^}]*)\}/gu)].map((match) => ({ selector: match[1]!.trim(), body: match[2]! }))

const bodyOf = (selector: string): string => rules(css)
  .filter((rule) => rule.selector.split(',').map((part) => part.trim()).includes(selector))
  .map((rule) => rule.body)
  .join(';')

describe('side drawer style preconditions', () => {
  it('declares the instance width on the drawer itself, not on a layout ancestor', () => {
    expect(bodyOf('.side-drawer')).toContain('--side-drawer-width:')
    expect(bodyOf('.side-drawer')).toContain('width: min(var(--side-drawer-width), 100%)')
  })

  it('takes the overlay tier out of the window drag band', () => {
    expect(bodyOf('.side-drawer--overlay')).toContain('-webkit-app-region: no-drag')
    expect(bodyOf('.side-drawer--overlay')).toContain('z-index: var(--layer-modal-top)')
  })

  it('takes the inline tier layering from the platform tokens, and the mask colour from --scrim', () => {
    expect(bodyOf('.side-drawer')).toContain('z-index: calc(var(--layer-side-drawer) + var(--side-drawer-slot, 0) * 2)')
    expect(bodyOf('.side-drawer__scrim')).toContain('z-index: calc(var(--layer-side-drawer-scrim) + var(--side-drawer-slot, 0) * 2)')
    expect(bodyOf('.side-drawer__scrim')).toContain('background: var(--scrim)')
    // 面板必须比自己的遮罩高一层：两块算出来同一档就点不到关闭键。
    expect(bodyOf('.side-drawer')).not.toContain('--layer-side-drawer-scrim')
  })

  it('defines each layer number exactly once, in the platform tokens', () => {
    expect((tokens.match(/--layer-side-drawer-scrim:/gu) ?? []).length).toBe(1)
    expect((tokens.match(/--layer-side-drawer:/gu) ?? []).length).toBe(1)
    expect(css).not.toMatch(/--layer-side-drawer[\w-]*:\s*\d+/u)
  })

  it('takes the entrance duration from the motion token, and keeps it under reduced motion', () => {
    expect(bodyOf('.side-drawer')).toContain('animation: side-drawer-in var(--motion-enter) ease-out')
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.side-drawer \{ animation: none; \}/u)
  })

  /**
   * B2-20（2026-12-25 用户反馈）：仅 `placement="right"` 的 inline 档从内容区右侧向左滑入，
   * 贴内容区右缘；默认 left 与 overlay 档行为不变。选择器排除 overlay，所以 overlay 即使传 right 也不变。
   */
  it('gives the right inline tier its own right-edge geometry, border, shadow and animation without touching left or overlay', () => {
    const RIGHT_INLINE = '.side-drawer[data-placement="right"]:not(.side-drawer--overlay)'
    const base = bodyOf('.side-drawer')
    const right = bodyOf(RIGHT_INLINE)
    const overlay = bodyOf('.side-drawer--overlay')

    // 基础（left）档一字未改。
    expect(base).toContain('position: absolute')
    expect(base).toContain('inset: 0 auto 0 0')
    expect(base).toContain('width: min(var(--side-drawer-width), 100%)')
    expect(base).toContain('background: var(--surface)')
    expect(base).toContain('border-right: 1px solid var(--border)')
    expect(base).toContain('box-shadow: 12px 0 32px color-mix(in srgb, var(--text) 18%, transparent)')
    expect(base).toContain('animation: side-drawer-in var(--motion-enter) ease-out')

    // right inline：绝对定位仍在定位容器内；inset 右/下/上贴齐，宽沿用基础 min(...,100%)，不越出容器。
    expect(right).toContain('inset: 0 0 0 auto')
    expect(right).not.toContain('position: fixed')
    expect(right).not.toMatch(/(?:^|[;\s])width\s*:/u)
    expect(right).not.toContain('border-radius:')
    expect(right).not.toMatch(/(?:^|[;\s])background\s*:/u)

    // 左描边 + 左向阴影，右缘无描边。
    expect(right).toContain('border-right: 0')
    expect(right).toContain('border-left: 1px solid var(--border)')
    expect(right).toContain('box-shadow: -12px 0 32px color-mix(in srgb, var(--text) 18%, transparent)')

    // 右向动画：translateX(12px)+opacity:0 → none+1；left 的 -12px 动画保持不变。
    expect(right).toContain('animation: side-drawer-in-right var(--motion-enter) ease-out')
    expect(css).toMatch(/@keyframes side-drawer-in-right\s*\{\s*from\s*\{\s*transform:\s*translateX\(12px\);\s*opacity:\s*0;\s*\}\s*to\s*\{\s*transform:\s*none;\s*opacity:\s*1;\s*\}\s*\}/u)
    expect(css).toMatch(/@keyframes side-drawer-in\s*\{\s*from\s*\{\s*transform:\s*translateX\(-12px\);/u)

    // reduced-motion 下 right 档也必须 animation:none（高特异性不能被更早的高特异性规则反超）。
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.side-drawer\[data-placement="right"\]:not\(\.side-drawer--overlay\) \{ animation: none; \}/u)

    // overlay 档仍走原固定定位与圆角，不被 right 选择器命中。
    expect(overlay).toContain('position: fixed')
    expect(overlay).toContain('z-index: var(--layer-modal-top)')
    expect(overlay).toContain('border-radius: 0 12px 12px 0')
    expect(overlay).not.toContain('inset: 0 0 0 auto')
    expect(RIGHT_INLINE).toContain(':not(.side-drawer--overlay)')
  })
})
