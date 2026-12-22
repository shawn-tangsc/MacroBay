import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { manualRatesBriefHeader, manualRatesBriefLines } from '@capabilities/macro-research'

/**
 * 手动宏观解读的「当前读数与门槛」对照（Chief 2026-12-07 拍板）。
 *
 * 用本机真实库导出的那份夹具（`__fixtures__/calendar-release-snapshot-2026-12-01.json`）当读数来源：
 * 10 年期 −1bp、2 年期 +5bp、实际利率 −1bp、利差 19bp，观测日一律 2026-11-30。
 * 门槛数字必须是 policy 里的那一份，不是这里再写一遍。
 */
type FixtureFact = Readonly<{ metric: string; value: unknown; observedAt: string | null }>
const here = dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(join(here, '__fixtures__', 'calendar-release-snapshot-2026-12-01.json'), 'utf8')) as Readonly<{ facts: readonly FixtureFact[] }>

describe('手动运行：当前读数与门槛（未越线）', () => {
  it('读真实快照，把每条读数与 policy 里的门槛并排写出来', () => {
    const lines = manualRatesBriefLines({ facts: fixture.facts, language: 'zh-CN' })!
    expect(lines.join('\n')).toContain('10 年期：单日变动 -1bp（观测 2026-11-30），门槛 8bp')
    expect(lines.join('\n')).toContain('2 年期：单日变动 +5bp（观测 2026-11-30），门槛 8bp')
    expect(lines.join('\n')).toContain('10 年期实际利率：单日变动 -1bp（观测 2026-11-30），门槛 10bp')
    // 利差只有水平、没有变动读数：照写水平并说明缺席，绝不自己相减。
    expect(lines.join('\n')).toContain('10Y−2Y 利差：19bp（观测 2026-11-30）')
    expect(lines.join('\n')).toContain('这次没有读数自己的变动值')
  })

  it('抬头必须写明未越线、不是触发证据', () => {
    const header = manualRatesBriefHeader('zh-CN')
    expect(header).toContain('未越线')
    expect(header).toContain('不是触发证据')
    expect(header).toContain('不得据此声称发生过越线事件')
  })

  it('一条读数都读不到时什么都不写，不补 0、不编门槛对照', () => {
    expect(manualRatesBriefLines({ facts: [], language: 'zh-CN' })).toBeUndefined()
    // 只有水平值、没有变动事实的腿不进对照（利差那一支除外，它本来就只写水平并说明缺席）。
    const onlyLevels = fixture.facts.filter(fact => !fact.metric.endsWith('-change-1d') && fact.metric !== 'us-10y-2y-term-spread')
    expect(manualRatesBriefLines({ facts: onlyLevels, language: 'zh-CN' })).toBeUndefined()
  })
})
