import { describe, expect, it } from 'vitest'

import { computeCalendarRevision } from '@platform/ai/product-tools/configurationRevision'
import {
  readCalendarConfiguration,
  readCalendarProviderSnapshot,
  readCalendarReleaseTimeSnapshot,
  readCalendarRevisionSnapshot
} from './calendarWriteState'
import type { MacroCalendarWriteOps } from './calendarWriteHandlers'

/**
 * 日历写审计的三类快照（从产品 agent-capabilities/writeState 迁入能力包）：
 * revision 只由 provider 开关与读者改过的发布时间算；快照值只带该动作真正动到的字段。
 */
const configuration = {
  providers: { 'macro-calendar-fed': true, 'macro-calendar-bls': false },
  releaseTimes: { 'US.CPI.2026-01': { scheduledAt: '2026-01-15T13:30:00.000Z', scheduledDate: '2026-01-15' } }
} as const

const ops = {
  readConfiguration: async () => configuration,
  readProviderState: async () => true,
  readReleaseTime: async (eventKey: string) => configuration.releaseTimes[eventKey as keyof typeof configuration.releaseTimes] ?? null
} as unknown as MacroCalendarWriteOps

describe('日历写审计快照', () => {
  it('配置读数与 revision 由同一份开关与发布时间算出', async () => {
    const state = await readCalendarConfiguration(ops)
    expect(state.revision).toBe(computeCalendarRevision(configuration))
    expect(state.providers).toEqual(configuration.providers)
    expect(state.releaseTimes).toEqual(configuration.releaseTimes)
  })

  it('provider 快照只带 enabled，发布时刻快照只带时刻与日期，空覆盖是 null 不是缺字段', async () => {
    const provider = await readCalendarProviderSnapshot(ops, 'macro-calendar-fed')
    expect(provider).toEqual({
      revision: computeCalendarRevision(configuration),
      value: { enabled: true }
    })
    const releaseTime = await readCalendarReleaseTimeSnapshot(ops, 'US.CPI.2026-01')
    expect(releaseTime).toEqual({
      revision: computeCalendarRevision(configuration),
      value: { releaseTime: '2026-01-15T13:30:00.000Z', releaseDate: '2026-01-15' }
    })
    const missing = await readCalendarReleaseTimeSnapshot(ops, 'US.CPI.2026-02')
    expect(missing).toEqual({
      revision: computeCalendarRevision(configuration),
      value: { releaseTime: null, releaseDate: null }
    })
    const revision = await readCalendarRevisionSnapshot(ops)
    expect(revision).toEqual({ revision: computeCalendarRevision(configuration), value: {} })
  })
})
