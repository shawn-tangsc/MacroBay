import { describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { observationIdentityOf, projectStandardValues } from './marketCalendarStandardProjection'

/** 观测行（Narwhal）投影出来的一条：这一轮它的实际值没有值，前值 1763。 */
const observed = (overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent => Object.freeze({
  eventKey: 'e-1', observationKey: 'observations:1', title: '续请失业金人数', countryCode: 'USA',
  eventType: 'economic-indicator', scheduledAt: '2026-11-25T13:30:00.000Z',
  consensus: null, providerPrevious: { displayValue: '1763' }, providerActual: null,
  source: 'Narwhal', sourceObservedAt: '2026-11-13T13:20:07.908Z', coverage: 'observed-unverified',
  ...overrides
} as MarketCalendarEvent)

/** 写入端写下的身份：三位国家码 + 规范码 + 期次。 */
const candidateKey = JSON.stringify(['narwhal', 'macro-calendar-narwhal-economic-data', 'zh',
  [Buffer.from('USA|US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT|2026-11-21').toString('base64url'), 1]])

// 标准行的两态：市场那几路双写进来的（narwhal/0xrouter）与官方 feed 写的（bls/bea/fed）。
// 「有标准行」不等于「经过官方核验」——后者才是 `coverage: 'available'` 的依据。
const standardRow = Object.freeze({
  providerActual: { displayValue: '1697' },
  providerPrevious: { displayValue: '1763' },
  consensus: null,
  sourceObservedAt: '2026-11-25T16:16:20.121Z',
  valueSourceProviders: ['narwhal']
})
const officialStandardRow = Object.freeze({ ...standardRow, valueSourceProviders: ['macro-calendar-bls'] })

describe('市场观测行有标准行时用标准行的值', () => {
  it('reads the identity written by the writer, not the title', () => {
    expect(observationIdentityOf(candidateKey))
      .toEqual({ countryCode: 'USA', metricKey: 'US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT', periodKey: '2026-11-21' })
    // 讲不出身份的行（讲话、会议）永远不去查标准行。
    expect(observationIdentityOf(JSON.stringify(['narwhal', 'd', 'zh', ['release-123', 1]]))).toBeUndefined()
    expect(observationIdentityOf(undefined)).toBeUndefined()
  })

  /** 判红一：标准行有值 → 值与时刻都换成标准行的；**但市场自己双写的行不许升「已核验」**。 */
  it('takes the standard row value and its own observation time, and keeps the market row unverified', () => {
    const projected = projectStandardValues({
      event: observed(),
      identity: observationIdentityOf(candidateKey),
      lookup: (input) => (input.countryCode === 'US' && input.metricKey === 'US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT'
        ? standardRow : undefined)
    })
    expect(projected.providerActual).toEqual({ displayValue: '1697' })
    expect(projected.sourceObservedAt).toBe('2026-11-25T16:16:20.121Z')
    // 这一行标准值是 narwhal 自己写的：它只是把观测抄了一遍，不是官方核验。
    expect(projected.coverage).toBe('observed-unverified')
  })

  /** 判红二（界面设计 2026-11-28）：只有官方 feed 写的标准行才升「已核验」，标记随之消失。 */
  it('marks the row verified only when the standard row was written by an official feed', () => {
    const projected = projectStandardValues({
      event: observed(),
      identity: observationIdentityOf(candidateKey),
      lookup: () => officialStandardRow
    })
    expect(projected.providerActual).toEqual({ displayValue: '1697' })
    expect(projected.coverage).toBe('available')
  })

  /**
   * 判红二（Chief 点名的守卫）：身份用三位 `USA`、标准表存两位 `US`。
   * **把归一那一步去掉，这条就得红**——不归一时整批行都会被判成「没有标准行」，
   * 列表上会全部标成「市场 · 未验证」（真库上实测 278 → 130）。
   */
  it('normalizes the three-letter identity country to the two-letter key the standard table stores', () => {
    const seen: string[] = []
    const projected = projectStandardValues({
      event: observed(),
      identity: { countryCode: 'USA', metricKey: 'US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT', periodKey: '2026-11-21' },
      lookup: (input) => {
        seen.push(input.countryCode)
        // 只认两位：三位写法的查询一律当「没有这一行」——正是归一缺失时会发生的事。
        return input.countryCode === 'US' ? standardRow : undefined
      }
    })
    expect(seen).toEqual(['US'])
    expect(projected.providerActual).toEqual({ displayValue: '1697' })
  })

  /** 判红三：标准表没有这个身份 → 照旧用观测值，行不消失，且仍标「市场 · 未验证」。 */
  it('keeps the observed row and leaves it unverified when no standard row exists', () => {
    const projected = projectStandardValues({
      event: observed(), identity: observationIdentityOf(candidateKey), lookup: () => undefined
    })
    expect(projected.providerActual).toBeNull()
    expect(projected.providerPrevious).toEqual({ displayValue: '1763' })
    expect(projected.sourceObservedAt).toBe('2026-11-13T13:20:07.908Z')
    expect(projected.coverage).toBe('observed-unverified')
  })

  /** 标准行与观测行的值不同 → 只显示标准行那个，不来回跳、不混拼字段。 */
  it('never mixes the two rows field by field', () => {
    const projected = projectStandardValues({
      event: observed({ consensus: { displayValue: '1800' } }),
      identity: observationIdentityOf(candidateKey),
      lookup: () => ({ ...standardRow, consensus: null })
    })
    expect(projected.consensus).toBeNull()
    expect(projected.providerActual).toEqual({ displayValue: '1697' })
  })
})