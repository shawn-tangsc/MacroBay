import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 守卫（**棘轮**，不是行为红证）：窄屏下「外层模块网格」不许再停在 3 列基准。
 *
 * 2026-11-26 pad 竖屏截图：抽屉详情栏只有约 420，`--module-span` 让政策路径 / 恐惧与贪婪 /
 * 永续持仓这三张模块卡各占 2 列（约 270），卡内却早在 ≤1180 就降到 2 列，
 * 于是每张数据卡内宽约 110——「FOMC 决议…」「美联储官方…」「RealMarketAPI…」「Twelve Data 宏观…」
 * 全部被省略号切掉，开关与频率下拉被推到卡片外（`.business-card` 那条 `overflow-x: auto`
 * 本意是「长名字宁可自己横向滚动」，在 pad 宽度上等于每张卡都要横滚）。
 *
 * 判据只有两条，都是**结构**：内层有断点，外层就必须有同一档；窄屏再收一档给数据卡。
 * 为什么不写「渲染出来不截断」：那要量真实画布，属于界面设计的探针，不是本文件的活
 * （`docs-private` 规矩：断言某条规则存在只是棘轮，要证行为就得把那一层去掉量计算值）。
 *
 * 这套形状已经被咬过三次（2026-11-11 两层卡片、2026-11-22 核心指标被压成 1/9、2026-11-26 pad），
 * 所以这里连「哪一档断点」一起钉住：值可以调，档位不许缺。
 */
const CSS = 'products/market-intelligence/desktop/settings/intelligence-sources/intelligence-sources.css'

type Block = { maxWidth: number; body: string }
type Rule = { selector: string; body: string }

/** 取所有 `@media (max-width: N)` 块（大括号配平，不靠缩进）。 */
export function narrowBlocks(source: string): Block[] {
  const out: Block[] = []
  const header = /@media\s*\(max-width:\s*(\d+)px\)\s*\{/gu
  for (const match of source.matchAll(header)) {
    const start = match.index + match[0].length
    let depth = 1
    let index = start
    while (index < source.length && depth > 0) {
      const char = source[index]
      if (char === '{') depth += 1
      else if (char === '}') depth -= 1
      index += 1
    }
    out.push({ maxWidth: Number(match[1]), body: source.slice(start, index - 1) })
  }
  return out
}

/** 块里的规则：`选择器 { 声明 }`，只取这一层（不递归）。 */
export function rulesIn(body: string): Rule[] {
  return [...body.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((match) => ({
    selector: match[1]!.trim(),
    body: match[2]!
  }))
}

function hitsSelector(selector: string, wanted: string): boolean {
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[\\s,])${escaped}(?![\\w-])`, 'u').test(selector)
}

function singleColumn(body: string): boolean {
  return /grid-template-columns\s*:\s*(?:minmax\(0(?:px)?,\s*1fr\)|1fr)/u.test(body)
}

/**
 * 窄屏版式缺什么，逐条列出。空数组 = 结构齐。
 *
 * **判据是「这条规则在目标宽度上生效」，不是「某个 ≤N 的块里有它」**：旧文件里已经有一条
 * `@media (max-width: 820px)` 把 `.business-cell-grid` 收成单列，但那档在 pad 的 ~1024/1080
 * 视口上根本不生效——按「≤1100 存在即可」判，旧形状会被误判为合格（第一版就这么错的，
 * 夹具立刻红出来）。所以要求 `max-width` **不小于**目标宽度。
 */
export function narrowLayoutProblems(source: string): string[] {
  const blocks = narrowBlocks(source)
  const problems: string[] = []

  /* 1180 那档：外层模块网格必须已经降到单列。低于 1180 的块（比如 820）在 1180 上不生效，不算。 */
  const moduleBlocks = blocks.filter((block) => block.maxWidth >= 1180)
  const moduleGrid = moduleBlocks.some((block) =>
    rulesIn(block.body).some((rule) => hitsSelector(rule.selector, '.business-module-grid') && singleColumn(rule.body)))
  if (!moduleGrid) problems.push('≤1180 没有把 .business-module-grid 降到单列：外层还是 3 列基准，pad 下模块卡只剩 ~270')

  const spanNeutral = moduleBlocks.some((block) => rulesIn(block.body)
    .some((rule) => hitsSelector(rule.selector, '.business-module-grid > .business-card')
      && /grid-column\s*:\s*span\s+1\b/u.test(rule.body)))
  if (!spanNeutral) problems.push('≤1180 没有中性化 --module-span（.business-module-grid > .business-card { grid-column: span 1 }）：单列后仍按 2 列占位')

  /* 1100 那档：数据卡必须在 pad 宽度上是单列（820 那档在 1024/1080 上不生效，不能拿来充数）。 */
  const cellBlocks = blocks.filter((block) => block.maxWidth >= 1100)
  const cellGrid = cellBlocks.some((block) =>
    rulesIn(block.body).some((rule) => hitsSelector(rule.selector, '.business-cell-grid') && singleColumn(rule.body)))
  if (!cellGrid) problems.push('≤1100 没有把 .business-cell-grid 降到单列：pad 下每张数据卡只有 ~190，源名仍被截')

  return problems
}

describe('pad 宽度下外层模块网格必须跟着降列', () => {
  it('detects a stylesheet that only narrows the inner grid (fixture: 这一版就是那个形状)', () => {
    const base = [
      '.business-module-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }',
      '@media (max-width: 1180px) { .business-cell-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }',
      '@media (max-width: 820px) { .business-cell-grid { grid-template-columns: minmax(0, 1fr); } }'
    ].join('\n')
    expect(narrowLayoutProblems(base)).toEqual([
      '≤1180 没有把 .business-module-grid 降到单列：外层还是 3 列基准，pad 下模块卡只剩 ~270',
      '≤1180 没有中性化 --module-span（.business-module-grid > .business-card { grid-column: span 1 }）：单列后仍按 2 列占位',
      '≤1100 没有把 .business-cell-grid 降到单列：pad 下每张数据卡只有 ~190，源名仍被截'
    ])
  })

  it('accepts the shapes it is meant to accept', () => {
    const fixed = [
      '@media (max-width: 1180px) {',
      '  .business-module-grid { grid-template-columns: minmax(0, 1fr); }',
      '  .business-module-grid > .business-card { grid-column: span 1; }',
      '}',
      '@media (max-width: 1100px) {',
      '  .business-cell-grid { grid-template-columns: minmax(0, 1fr); }',
      '}'
    ].join('\n')
    expect(narrowLayoutProblems(fixed)).toEqual([])
  })

  it('reads block boundaries by braces, not by indentation', () => {
    const nested = '@media (max-width: 1100px) {\n  .x {\n    grid-template-columns: 1fr;\n  }\n}'
    const blocks = narrowBlocks(nested)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.maxWidth).toBe(1100)
    expect(rulesIn(blocks[0]!.body)).toEqual([{ selector: '.x', body: '\n    grid-template-columns: 1fr;\n  ' }])
  })

  it('keeps the real stylesheet narrow-safe', () => {
    const source = readFileSync(join(process.cwd(), CSS), 'utf8')
    expect(narrowLayoutProblems(source)).toEqual([])
  })
})
