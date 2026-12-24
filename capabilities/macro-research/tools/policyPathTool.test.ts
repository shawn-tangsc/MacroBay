import { afterEach, describe, expect, it, vi } from 'vitest'

import { handleGetPolicyPath, policyPathTool, setPolicyPathToolReader } from './policyPathTool'

afterEach(() => {
  setPolicyPathToolReader(undefined)
})

const reading = {
  meetingDate: '2026-12-09', daysUntilMeeting: 39, hasProjectionMaterials: true,
  targetRange: { lowerPercent: 3.75, upperPercent: 4 },
  probability: {
    venue: 'polymarket', outcome: 'hike-25', value: 0.71, asOf: '2026-10-30T15:00:00.000Z',
    // 逐点序列是画图用的输入，1600 条进模型上下文是事故；这条用例就是那个「不许」的判据。
    series: [
      { at: '2026-10-29T15:00:00.000Z', values: { 'no-change': 0.28, 'hike-25': 0.71, 'hike-50-plus': 0, 'cut-25': 0.01, 'cut-50-plus': 0 } },
      { at: '2026-10-30T15:00:00.000Z', values: { 'no-change': 0.28, 'hike-25': 0.71, 'hike-50-plus': 0, 'cut-25': 0.01, 'cut-50-plus': 0 } }
    ]
  },
  staleness: 'live'
}

function withReading(value: unknown) {
  setPolicyPathToolReader(vi.fn(() => value) as never)
}

describe('get_policy_path capability tool', () => {
  it('declares a time-bounded read-only tool with the policy-path handler key', () => {
    expect(policyPathTool).toMatchObject({
      readOnly: true,
      requiresTemporalBoundary: true,
      requiresApproval: 'never',
      handlerKey: 'get-policy-path',
      timeoutMs: 5_000
    })
    expect(policyPathTool.inputSchema).toMatchObject({ required: ['asOf'], additionalProperties: false })
    expect(policyPathTool.description).toContain('expectationBp')
    expect(policyPathTool.description).toContain('五档完整分布')
    expect(policyPathTool.description).toContain('24h/7d')
    expect(policyPathTool.description).toContain('range30dCoverage')
    expect(policyPathTool.description).toContain('range30d-coverage-incomplete')
  })

  it('answers with the same reading the panel shows and names the price caveat', async () => {
    withReading(reading)
    const result = await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' })
    expect(result).toMatchObject({ state: 'available', meetingDate: '2026-12-09' })
    expect((result as { caveats: string[] }).caveats).toContain('odds-are-market-pricing')
  })

  it('never ships the drawn series to the model', async () => {
    withReading(reading)
    const result = await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' }) as {
      reading: { probability?: Record<string, unknown> }
    }
    expect(result.reading.probability).toBeDefined()
    expect(result.reading.probability).not.toHaveProperty('series')
    expect(result.reading.probability).not.toHaveProperty('seriesTruncated')
    expect(result.reading.probability).toMatchObject({ outcome: 'hike-25', value: 0.71 })
  })

  it('补期望水平 expectationBp（用现有 expectationBp 算法算序列末点，五档完整分布一并保留）', async () => {
    withReading(reading)
    const result = await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' }) as {
      reading: { probability?: Record<string, unknown> }
    }
    // 0.28*0 + 0.71*25 + 0.01*(-25) = 17.5bp
    expect(result.reading.probability).toMatchObject({
      outcome: 'hike-25', value: 0.71, expectationBp: 17.5
    })
    const distribution = {
      'no-change': 0.2, 'hike-25': 0.3, 'hike-50-plus': 0.1, 'cut-25': 0.3, 'cut-50-plus': 0.1
    }
    withReading({
      ...reading,
      probability: { venue: 'polymarket', outcome: 'hike-25', value: 0.3, asOf: '2026-10-30T15:00:00.000Z', distribution }
    })
    const withDistribution = await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' }) as {
      reading: { probability?: Record<string, unknown> }
    }
    // 0.3*25 + 0.1*50 + 0.3*(-25) + 0.1*(-50) = 0
    expect(withDistribution.reading.probability).toMatchObject({ expectationBp: 0, distribution })
  })

  it('range30d 未满 30 天：返回实际覆盖起止/天数/观测条数，并加 range30d-coverage-incomplete caveat', async () => {
    const series = [
      { at: '2026-12-09T20:52:00.000Z', values: { 'no-change': 0.3, 'hike-25': 0.7, 'hike-50-plus': 0, 'cut-25': 0, 'cut-50-plus': 0 } },
      { at: '2026-12-24T16:37:00.000Z', values: { 'no-change': 0.25, 'hike-25': 0.75, 'hike-50-plus': 0, 'cut-25': 0, 'cut-50-plus': 0 } }
    ]
    withReading({
      ...reading,
      probability: { ...reading.probability, asOf: '2026-12-24T16:37:00.000Z', range30d: { min: 0.25, max: 0.7 }, series }
    })
    const result = await handleGetPolicyPath({ asOf: '2026-12-24T16:37:00.000Z' }) as {
      caveats: string[]
      reading: { probability?: Record<string, unknown> }
    }
    expect(result.reading.probability).not.toHaveProperty('series')
    expect(result.reading.probability?.range30dCoverage).toEqual({
      windowDays: 30,
      observedFrom: '2026-12-09T20:52:00.000Z',
      observedTo: '2026-12-24T16:37:00.000Z',
      coveredDays: 14.8,
      observationCount: 2,
      complete: false
    })
    expect(result.caveats).toContain('range30d-coverage-incomplete')
  })

  it('range30d 覆盖满 30 天：complete=true 且不加 incomplete caveat', async () => {
    const series = [
      { at: '2026-12-01T00:00:00.000Z', values: { 'no-change': 0.3, 'hike-25': 0.7, 'hike-50-plus': 0, 'cut-25': 0, 'cut-50-plus': 0 } },
      { at: '2026-12-31T00:00:00.000Z', values: { 'no-change': 0.25, 'hike-25': 0.75, 'hike-50-plus': 0, 'cut-25': 0, 'cut-50-plus': 0 } }
    ]
    withReading({
      ...reading,
      probability: { ...reading.probability, asOf: '2026-12-31T00:00:00.000Z', range30d: { min: 0.25, max: 0.7 }, series }
    })
    const result = await handleGetPolicyPath({ asOf: '2026-12-31T00:00:00.000Z' }) as {
      caveats: string[]
      reading: { probability?: Record<string, unknown> }
    }
    expect(result.reading.probability?.range30dCoverage).toMatchObject({ coveredDays: 30, complete: true })
    expect(result.caveats).not.toContain('range30d-coverage-incomplete')
  })

  it('下一场会议的盘口同样去掉逐点序列并补期望水平', async () => {
    withReading({
      ...reading,
      followingMeeting: {
        meetingDate: '2027-01-27',
        probability: {
          venue: 'polymarket', outcome: 'no-change', value: 0.6, asOf: '2026-10-30T15:00:00.000Z',
          series: [
            { at: '2026-10-30T15:00:00.000Z', values: { 'no-change': 0.6, 'hike-25': 0.4, 'hike-50-plus': 0, 'cut-25': 0, 'cut-50-plus': 0 } }
          ]
        }
      }
    })
    const result = await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' }) as {
      reading: { followingMeeting?: { probability: Record<string, unknown>; meetingDate: string } }
    }
    expect(result.reading.followingMeeting?.meetingDate).toBe('2027-01-27')
    expect(result.reading.followingMeeting?.probability).not.toHaveProperty('series')
    expect(result.reading.followingMeeting?.probability).toMatchObject({ outcome: 'no-change', expectationBp: 10 })
  })

  it('marks a missing 24h change and a stale SEP meeting as caveats', async () => {
    withReading({
      ...reading,
      sep: { asOf: '2026-09-16', medianPath: { y2026: 4.1 }, sourceUrl: 'https://example.invalid' }
    })
    const result = await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' })
    expect((result as { caveats: string[] }).caveats).toEqual(expect.arrayContaining([
      'twenty-four-hour-change-not-yet-available', 'projections-from-latest-sep-meeting'
    ]))
  })

  it('refuses an answer without a usable boundary, a meeting, or a wired reader', async () => {
    withReading(reading)
    expect(await handleGetPolicyPath({})).toMatchObject({ state: 'unavailable', failureCode: 'as-of-invalid' })
    withReading(undefined)
    expect(await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' }))
      .toMatchObject({ state: 'unavailable', failureCode: 'meeting-not-found' })
    setPolicyPathToolReader(undefined)
    expect(await handleGetPolicyPath({ asOf: '2026-10-30T15:01:00.000Z' }))
      .toMatchObject({ state: 'unavailable', failureCode: 'meeting-not-found' })
  })
})
