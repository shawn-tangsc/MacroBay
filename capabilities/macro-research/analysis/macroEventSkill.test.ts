import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const skill = readFileSync(join(__dirname, '../skills/macro-event-analysis/SKILL.md'), 'utf8')

describe('辰龙宏观解读 skill：按需用只读工具取数 + 历史参照', () => {
  it('写明六个只读工具按需取数与各自能拿到的读数', () => {
    for (const tool of [
      'get_macro_rates_snapshot', 'get_policy_path', 'get_macro_market_snapshot',
      'query_macro_calendar', 'get_market_analysis_context', 'explain_figure'
    ]) {
      expect(skill).toContain(tool)
    }
    expect(skill).toContain('3M/2Y/5Y/10Y/30Y')
    expect(skill).toContain('一年区间')
    expect(skill).toContain('当前值一年分位')
    expect(skill).toContain('单日变动一年分位')
    expect(skill).toContain('期望水平（bp）')
    expect(skill).toContain('离岸人民币')
    expect(skill).toContain('按 from/to')
    expect(skill).toContain('range30dCoverage')
    expect(skill).toContain('不许写「近 30 日区间」')
    expect(skill).toContain('未满 30 天写实际覆盖起止与天数')
  })

  it('要求工具读数写清工具来源与读数截至时刻，并说明不在快照里的数只记 unchecked', () => {
    expect(skill).toContain('写明工具来源与读数截至时刻')
    expect(skill).toContain('unchecked')
    expect(skill).toContain('不会因此回问、拦截')
    expect(skill).toContain('不编数')
  })

  it('不再出现与现流程矛盾的「只用这些」「正文数字只能来自冻结快照 / 本机库」', () => {
    expect(skill).not.toContain('只用这些')
    expect(skill).not.toContain('正文里的数字只能来自这里')
    expect(skill).not.toContain('正文里的数字只能来自冻结快照')
    expect(skill).not.toContain('正文只认本次快照')
  })
})
