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

function rulesOfText(raw: string): ReadonlyArray<Readonly<{ selector: string; body: string }>> {
  const css = raw.replace(/\/\*[\s\S]*?\*\//gu, '')
  const rules: Array<Readonly<{ selector: string; body: string }>> = []
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const selector = (match[1] ?? '').trim()
    if (selector === '' || selector.startsWith('/*')) continue
    rules.push({ selector, body: match[2] ?? '' })
  }
  return rules
}

function rulesOf(file: string): ReadonlyArray<Readonly<{ selector: string; body: string }>> {
  return rulesOfText(readFileSync(join(ROOT, file), 'utf8'))
}

/** 抽屉骨架已迁壳（B2b-2b 起壳持骨架与 CSS）；产品只看它给的内容区那一处内距。 */
const SHELL_DRAWER_CSS = join(process.cwd(), 'apps/desktop-shell/src/renderer/src/shell/agent-hall/taskDetailDrawer.css')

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
  it('内容区只给一次内距：4px 16px 28px（v2）', () => {
    const rule = rulesOfText(readFileSync(SHELL_DRAWER_CSS, 'utf8'))
      .find((entry) => entry.selector === '.agent-task-detail__body')
    expect(rule?.body).toContain('padding: 4px 16px 28px')
  })

  it('五类块自身没有左右内距（多一处就往里缩）', () => {
    // 只看这五块**本人**的盒子；组内头与体、时间线空提示是「内部内距」，不算越线。
    const blocked = ['.post-run__post', '.post-run__status', '.post-run__tl', '.post-run__title-row', '.post-run .collapsible-group']
    const rules = rulesOf('postRunDetail.css')
      .filter((entry) => blocked.includes(entry.selector))
    expect(rules.length).toBeGreaterThan(0)
    const problems = rules.flatMap((rule) => horizontalInsetProblems(rule.selector, rule.body))
    expect(problems).toEqual([])
  })

  it('状态条按 v2：12px muted（不再用上一版的 accent／加粗）', () => {
    const rules = rulesOf('postRunDetail.css').filter((entry) => entry.selector === '.post-run__status')
    const last = rules[rules.length - 1]
    expect(last?.body).toContain('font-size: var(--post-fs-meta)')
    expect(last?.body).toContain('color: var(--muted)')
  })

  it('标题行右侧两颗动作贴右线：只靠 margin-left auto，不写固定右距', () => {
    const actions = rulesOf('postRunDetail.css').find((entry) => entry.selector === '.post-run__title-actions')
    expect(actions?.body).toContain('margin-left: auto')
    expect(horizontalInsetProblems('.post-run__title-actions', actions?.body ?? '')).toEqual([])
  })
})
