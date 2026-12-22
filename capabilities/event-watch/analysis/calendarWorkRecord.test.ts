import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'

import { buildCalendarEventWorkRecord } from './calendarWorkRecord'
import { eventWatchAnalysisHookContributions } from './hooks'

const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const runFixture = JSON.parse(readFileSync(new URL('run.json', GOLDEN), 'utf8')) as {
  run: Readonly<Record<string, unknown>>
}
const recordsFixture = JSON.parse(readFileSync(new URL('records.json', GOLDEN), 'utf8')) as {
  workRecord: { runLogRow: Readonly<Record<string, unknown>> }
}

const contextWith = (run: Readonly<Record<string, unknown>>): AnalysisWorkRecordContext => ({
  run: run as never,
  now: String(run.queuedAt),
  timeZone: 'Asia/Shanghai',
  snapshot: { facts: [], evidenceRefs: [] } as never,
  output: {}
} as AnalysisWorkRecordContext)

describe('event-watch base.buildWorkRecord（W2）', () => {
  it('日历发布的运行记录与切前 runLogRowFor 基线同形：actor zodiac-ox、run:<id>、ox.aiAction', () => {
    const record = buildCalendarEventWorkRecord(contextWith(runFixture.run))
    expect(record).toBeDefined()
    const oldRow = recordsFixture.workRecord.runLogRow
    expect(record).toMatchObject({
      actorKey: oldRow.actorKey,
      workKey: oldRow.workKey,
      titleKey: oldRow.titleKey,
      moduleId: oldRow.moduleId,
      detailRef: oldRow.detailRef
    })
    expect(record?.actorKey).toBe('zodiac-ox')
    expect(record?.workKey).toBe('run:mi-ar-golden-1')
    expect(record?.titleKey).toMatch(/\.aiAction$/)
    expect(record).not.toHaveProperty('payload')
    expect(record).not.toHaveProperty('titleParams')
  })

  it('非日历模块/触发返回 undefined，不替别的能力编内容', () => {
    const base = runFixture.run
    expect(buildCalendarEventWorkRecord(contextWith({
      ...base, moduleId: 'open-interest', triggerKey: 'signal.open-interest.oi-liquidation-proxy'
    }))).toBeUndefined()
    expect(buildCalendarEventWorkRecord(contextWith({
      ...base, moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-btc'
    }))).toBeUndefined()
  })

  it('base 已挂 buildWorkRecord，且根入口与钩子贡献同一函数', () => {
    const contribution = eventWatchAnalysisHookContributions[0]!
    expect(contribution.base?.buildWorkRecord).toBe(buildCalendarEventWorkRecord)
  })
})
