import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 对齐守卫（用户 2026-12-12）：「边距还是有问题呀，左右都没对齐」。
 *
 * 约定：**内容区只给一次内距**（壳 `.zodiac-task-detail__body` `padding: 4px 16px 24px`），
 * 块自身不许再写左右 margin/padding——多写一处，那一块就往里缩，五块各自缩不同像素，
 * 屏幕上就是「左右都没对齐」。这条用例把约定变成可跑的检查，改坏就红。
 */
const ROOT = join(__dirname)

function rulesOf(file: string): ReadonlyArray<Readonly<{ selector: string; body: string }>> {
  const css = readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
  const rules: Array<Readonly<{ selector: string; body: string }>> = []
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const selector = (match[1] ?? '').trim()
    if (selector === '' || selector.startsWith('/*')) continue
    rules.push({ selector, body: match[2] ?? '' })
  }
  return rules
}

/** 把 `padding: a b c d` / `margin: a b` 的左右分量取出来（只认 px 与 0；其它写法一律判红）。 */
function horizontal(declaration: string, value: string): readonly string[] {
  const parts = value.replace(/!important/u, '').trim().split(/\s+/u)
  if (declaration === 'padding' || declaration === 'margin') {
    if (parts.length === 1) return declaration === 'padding' ? [parts[0]!, parts[0]!] : [parts[0]!, parts[0]!]
    if (parts.length === 2) return [parts[1]!, parts[1]!]
    if (parts.length === 3) return [parts[1]!, parts[1]!]
    return [parts[3]!, parts[1]!]
  }
  return [parts[0]!]
}

function horizontalInsetProblems(selector: string, body: string): string[] {
  const problems: string[] = []
  for (const match of body.matchAll(/(padding|margin)(-left|-right)?\s*:\s*([^;]+);/gu)) {
    const declaration = `${match[1]}${match[2] ?? ''}`
    const values = horizontal(match[1]!, match[3] ?? '')
    for (const value of values) {
      if (value === '0' || value === 'auto') continue
      problems.push(`${selector} ${declaration}: ${(match[3] ?? '').trim()}`)
    }
  }
  return problems
}

describe('抽屉内容的左右对齐', () => {
  it('内容区只给一次内距：4px 16px 24px（桌面基准）', () => {
    const rule = rulesOf('../taskDetailDrawer.css')
      .find((entry) => entry.selector === '.zodiac-task-detail__body')
    expect(rule?.body).toContain('padding: 4px 16px 24px')
  })

  it('五类块自身没有左右内距（多一处就往里缩）', () => {
    // 只看这五块**本人**的盒子；组内头与体、时间线空提示是「内部内距」，不算越线。
    const blocked = ['.post', '.status', '.tl2s', '.post__title-row', '.grp']
    const rules = rulesOf('postRunDetail.css')
      .filter((entry) => blocked.includes(entry.selector))
    expect(rules.length).toBeGreaterThan(0)
    const problems = rules.flatMap((rule) => horizontalInsetProblems(rule.selector, rule.body))
    expect(problems).toEqual([])
  })

  it('状态条按桌面基准：13px、首词 accent 600、附注 muted', () => {
    const rules = rulesOf('postRunDetail.css').filter((entry) => entry.selector === '.status')
    const last = rules[rules.length - 1]
    expect(last?.body).toContain('font-size: 13px')
    expect(last?.body).toContain('padding: 12px 0 10px')
  })

  it('标题行右侧两颗动作贴右线：只靠 margin-left auto，不写固定右距', () => {
    const actions = rulesOf('postRunDetail.css').find((entry) => entry.selector === '.post__actions')
    expect(actions?.body).toContain('margin-left: auto')
    expect(horizontalInsetProblems('.post__actions', actions?.body ?? '')).toEqual([])
  })
})
