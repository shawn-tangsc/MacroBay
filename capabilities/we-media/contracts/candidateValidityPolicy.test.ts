import { describe, expect, it } from 'vitest'

import {
  applyCandidateValidityPolicy,
  candidateValidityBeyondAnyCapOf,
  candidateValidityExceedsPolicyOf,
  candidateValidityPolicyOf,
  CANDIDATE_VALIDITY_CAP_HOURS,
  CANDIDATE_VALIDITY_CAP_MS,
  isRoosterShortWindowRow,
  parseCandidateTimelinessKind,
  POLICY_EARNINGS_WINDOW_MS,
  RELEASED_ACTUAL_WINDOW_MS,
  STANDARD_VALIDITY_WINDOW_MS,
  storedCandidateTimelinessKindOf
} from './candidateValidityPolicy'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

const internalView = (providerId: string, sourceRef: string) => ({
  pool: 'view' as const, providerId, sourceRef, eventAt: NOW - 2 * HOUR, nowMs: NOW
})

describe('§9.57 酉鸡 1 小时短打：硬上限 + 旧酉鸡不回溯', () => {
  const rooster = {
    pool: 'view' as const, providerId: 'zodiac-rooster', sourceRef: 'analysis-run:run-r',
    eventAt: NOW - 10 * 60_000, nowMs: NOW
  }
  it('duration 8h 截到 1h；none 归一成 duration 1h；until_next_release 截到 anchor+1h；timingUntil 压到 validUntil', () => {
    expect(applyCandidateValidityPolicy({ ...rooster, validityKind: 'duration', validityHours: 8 })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'duration', validityHours: 1,
      validUntil: NOW + 50 * 60_000, capped: true, exempt: false
    })
    expect(applyCandidateValidityPolicy({ ...rooster, validityKind: 'none' })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'duration', validityHours: 1,
      validUntil: NOW + 50 * 60_000, capped: true, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      ...rooster, validityKind: 'until_next_release', validUntil: NOW + 6 * 3_600_000, timingUntil: NOW + 6 * 3_600_000
    })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'until_next_release',
      validUntil: NOW + 50 * 60_000, timingUntil: NOW + 50 * 60_000, capped: true, exempt: false
    })
  })

  it('锚点取 eventAt 否则 sourcePublishedAt；截断后已过期 → timeliness-expired；两档同规则（analysis-series 也认）', () => {
    const anchor = NOW - 90 * 60_000
    expect(applyCandidateValidityPolicy({
      ...rooster, eventAt: null, sourcePublishedAt: anchor,
      validityKind: 'duration', validityHours: 8
    })).toEqual({ ok: false, reason: 'timeliness-expired', detail: 'validity-window-passed' })
    expect(applyCandidateValidityPolicy({
      pool: 'view', providerId: 'zodiac-rooster', sourceRef: 'analysis-series:zodiac-rooster:daily-strategy:run-a',
      eventAt: NOW - 10 * 60_000, nowMs: NOW, validityKind: 'until_next_release', validUntil: NOW + 4 * 3_600_000
    })).toMatchObject({ ok: true, validUntil: NOW + 50 * 60_000, capped: true, exempt: false })
  })

  it('辰龙/戌狗/丑牛豁免不变；酉鸡播报素材（material）不按酉鸡 1h，按普通 12h', () => {
    expect(applyCandidateValidityPolicy({
      pool: 'view', providerId: 'zodiac-dog', sourceRef: 'analysis-run:x', eventAt: NOW - 60_000, nowMs: NOW,
      validityKind: 'duration', validityHours: 24
    })).toMatchObject({ ok: true, validityHours: 24, exempt: true })
    expect(applyCandidateValidityPolicy({
      pool: 'material', providerId: 'zodiac-rooster', sourceRef: 'calendar-broadcast:x', eventAt: NOW - 60_000, nowMs: NOW,
      validityKind: 'duration', validityHours: 24
    })).toMatchObject({ ok: true, validityHours: 12, capped: true, exempt: false })
  })

  it('旧酉鸡 >1h 不按新 1h 回溯（超上限判定 false、不清理）；旧酉鸡 8h 不算短打窗口', () => {
    expect(candidateValidityExceedsPolicyOf({
      pool: 'view', providerId: 'zodiac-rooster', sourceRef: 'analysis-run:old', eventAt: NOW - HOUR,
      validityKind: 'duration', validityHours: 8, validUntil: NOW + 7 * HOUR, nowMs: NOW
    })).toBe(false)
    expect(candidateValidityExceedsPolicyOf({
      pool: 'view', providerId: 'zodiac-rooster', sourceRef: 'analysis-run:old', eventAt: NOW - HOUR,
      validityKind: 'none', validityHours: null, validUntil: null, nowMs: NOW
    })).toBe(false)
    expect(isRoosterShortWindowRow({
      provider_id: 'zodiac-rooster', pool: 'view', source_ref: 'analysis-run:old', validity_kind: 'duration', validity_hours: 8
    })).toBe(false)
    expect(isRoosterShortWindowRow({
      provider_id: 'zodiac-rooster', pool: 'view', source_ref: 'analysis-run:new', validity_kind: 'duration', validity_hours: 1
    })).toBe(true)
    expect(isRoosterShortWindowRow({
      provider_id: 'zodiac-rooster', pool: 'material', source_ref: 'calendar-broadcast:x', validity_kind: 'duration', validity_hours: 1
    })).toBe(false)
    expect(isRoosterShortWindowRow({
      provider_id: 'zodiac-rooster', pool: 'view', source_ref: 'analysis-run:old', validity_kind: 'duration', validity_hours: 2
    })).toBe(false)
  })
})

describe('§9.48.1 唯一分类与上限表', () => {
  it('顺序固定：released-actual 3h → 内部分析四家观点豁免 → policy-earnings 7d → standard 12h', () => {
    expect(CANDIDATE_VALIDITY_CAP_HOURS).toEqual({ 'released-actual': 3, 'policy-earnings': 168, standard: 12 })
    expect(CANDIDATE_VALIDITY_CAP_MS).toEqual({
      'released-actual': RELEASED_ACTUAL_WINDOW_MS,
      'policy-earnings': POLICY_EARNINGS_WINDOW_MS,
      standard: STANDARD_VALIDITY_WINDOW_MS
    })
    expect(parseCandidateTimelinessKind(undefined)).toBe('standard')
    expect(parseCandidateTimelinessKind('policy-earnings')).toBe('policy-earnings')
    expect(parseCandidateTimelinessKind('bogus')).toBeUndefined()
    expect(storedCandidateTimelinessKindOf(null)).toBe('standard')
    expect(storedCandidateTimelinessKindOf('bogus-old')).toBe('standard')
  })

  it('内部分析四家观点（view+四家 providerId+前缀）豁免（酉鸡另按 1h）；丑牛播报素材/普通/旧行按 standard；policy 7d', () => {
    for (const providerId of ['zodiac-dragon', 'zodiac-dog', 'zodiac-ox']) {
      for (const prefix of ['analysis-run:', 'analysis-series:', 'calendar-interpretation:', 'calendar-broadcast:']) {
        const policy = candidateValidityPolicyOf(internalView(providerId, `${prefix}x`))
        expect(policy).toMatchObject({ exempt: true, capHours: null, capMs: null, timelinessKind: 'standard' })
      }
    }
    for (const prefix of ['analysis-run:', 'analysis-series:']) {
      const policy = candidateValidityPolicyOf(internalView('zodiac-rooster', `${prefix}x`))
      expect(policy).toMatchObject({ exempt: false, capHours: 1, capMs: 3_600_000, timelinessKind: 'standard' })
    }
    // 丑牛 calendar-broadcast 播报素材是 material，不豁免。
    expect(candidateValidityPolicyOf({
      pool: 'material', providerId: 'zodiac-ox', sourceRef: 'calendar-broadcast:x', nowMs: NOW
    })).toMatchObject({ exempt: false, capHours: 12, timelinessKind: 'standard' })
    // 仅看 sourceKind 不算内部分析：旧申猴热点不在这条谓词里（provider 非四家）。
    expect(candidateValidityPolicyOf({
      pool: 'view', providerId: 'zodiac-monkey', sourceRef: 'analysis-run:x', nowMs: NOW
    })).toMatchObject({ exempt: false, capHours: 12 })
    // 四家但 prefix 不是三前缀之一也不豁免（如 hot-topic）。
    expect(candidateValidityPolicyOf({
      pool: 'view', providerId: 'zodiac-dog', sourceRef: 'square-hot-topic:x', nowMs: NOW
    })).toMatchObject({ exempt: false, capHours: 12 })
    expect(candidateValidityPolicyOf({ pool: 'material', timelinessKind: 'policy-earnings', nowMs: NOW }))
      .toMatchObject({ exempt: false, capHours: 168, timelinessKind: 'policy-earnings' })
    expect(candidateValidityPolicyOf({ pool: 'material', timelinessKind: 'released-actual', nowMs: NOW }))
      .toMatchObject({ exempt: false, capHours: 3, timelinessKind: 'released-actual' })
  })

  it('旧行/缺字段照读：unknown 按 standard；旧锚点从 eventAt 或 sourcePublishedAt 取', () => {
    expect(candidateValidityPolicyOf({
      pool: 'material', timelinessKind: null, eventAt: NOW - 5 * HOUR, sourcePublishedAt: NOW - 1 * HOUR, nowMs: NOW
    })).toMatchObject({ timelinessKind: 'standard', capHours: 12, anchorAt: NOW - 5 * HOUR })
    expect(candidateValidityPolicyOf({
      pool: 'material', timelinessKind: 'legacy-unknown', sourcePublishedAt: NOW - 2 * HOUR, nowMs: NOW
    })).toMatchObject({ timelinessKind: 'standard', anchorAt: NOW - 2 * HOUR })
  })
})

describe('§9.48.1 accept 硬截断', () => {
  it('standard duration 超 12h 截到 12h；≤12h 不动；从事件/来源发布时间起算；已过窗拒绝', () => {
    expect(applyCandidateValidityPolicy({
      pool: 'material', eventAt: NOW - 2 * HOUR, nowMs: NOW, validityKind: 'duration', validityHours: 48
    })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'duration', validityHours: 12,
      validUntil: NOW + 10 * HOUR, capped: true, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', sourcePublishedAt: NOW - 1 * HOUR, nowMs: NOW, validityKind: 'duration', validityHours: 6
    })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'duration', validityHours: 6,
      validUntil: NOW + 5 * HOUR, capped: false, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', eventAt: NOW - 13 * HOUR, nowMs: NOW, validityKind: 'duration', validityHours: 48
    })).toEqual({ ok: false, reason: 'timeliness-expired', detail: 'validity-window-passed' })
  })

  it('standard until_next_release 超 anchor+12h 截到 12h；≤上限保留；空值拒绝', () => {
    expect(applyCandidateValidityPolicy({
      pool: 'view', sourcePublishedAt: NOW - 1 * HOUR, nowMs: NOW,
      validityKind: 'until_next_release', validUntil: NOW + 48 * HOUR
    })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'until_next_release',
      validUntil: NOW + 11 * HOUR, capped: true, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'view', sourcePublishedAt: NOW - 1 * HOUR, nowMs: NOW,
      validityKind: 'until_next_release', validUntil: NOW + 3 * HOUR
    })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'until_next_release',
      validUntil: NOW + 3 * HOUR, capped: false, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', nowMs: NOW, validityKind: 'until_next_release'
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'validUntil' })
  })

  it('standard none 归一成 duration 12h；policy-earnings none 归一成 168h；旧事件 >上限拒绝', () => {
    expect(applyCandidateValidityPolicy({
      pool: 'material', sourcePublishedAt: NOW - 2 * HOUR, nowMs: NOW, validityKind: 'none'
    })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'duration', validityHours: 12,
      validUntil: NOW + 10 * HOUR, capped: true, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', sourcePublishedAt: NOW - 2 * HOUR, nowMs: NOW,
      timelinessKind: 'policy-earnings', validityKind: 'none'
    })).toEqual({
      ok: true, timelinessKind: 'policy-earnings', validityKind: 'duration', validityHours: 168,
      validUntil: NOW + 166 * HOUR, capped: true, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', eventAt: NOW - 13 * HOUR, nowMs: NOW, validityKind: 'none'
    })).toEqual({ ok: false, reason: 'timeliness-expired', detail: 'validity-window-passed' })
    expect(applyCandidateValidityPolicy({
      pool: 'material', eventAt: NOW - 8 * 24 * HOUR, nowMs: NOW,
      timelinessKind: 'policy-earnings', validityKind: 'duration', validityHours: 24
    })).toEqual({ ok: false, reason: 'timeliness-expired', detail: 'validity-window-passed' })
  })

  it('policy-earnings 最多 7 天；duration 超 168h 截断、until_next_release 超 7d 截断', () => {
    expect(applyCandidateValidityPolicy({
      pool: 'material', eventAt: NOW - 24 * HOUR, nowMs: NOW,
      timelinessKind: 'policy-earnings', validityKind: 'duration', validityHours: 240
    })).toEqual({
      ok: true, timelinessKind: 'policy-earnings', validityKind: 'duration', validityHours: 168,
      validUntil: NOW + 144 * HOUR, capped: true, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', eventAt: NOW - 24 * HOUR, nowMs: NOW,
      timelinessKind: 'policy-earnings', validityKind: 'until_next_release', validUntil: NOW + 300 * HOUR
    })).toEqual({
      ok: true, timelinessKind: 'policy-earnings', validityKind: 'until_next_release',
      validUntil: NOW + 144 * HOUR, capped: true, exempt: false
    })
  })

  it('内部分析观点豁免：duration 48h 不截、none 保留、policy/until 原样；丑牛播报不豁免', () => {
    const id = { pool: 'view' as const, providerId: 'zodiac-dog', sourceRef: 'analysis-run:run-1', eventAt: NOW - HOUR, nowMs: NOW }
    expect(applyCandidateValidityPolicy({ ...id, validityKind: 'duration', validityHours: 48 })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'duration', validityHours: 48,
      validUntil: NOW + 47 * HOUR, capped: false, exempt: true
    })
    expect(applyCandidateValidityPolicy({ ...id, validityKind: 'none' })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'none', capped: false, exempt: true
    })
    expect(applyCandidateValidityPolicy({
      pool: 'view', providerId: 'zodiac-dragon', sourceRef: 'calendar-interpretation:x',
      eventAt: NOW - 2 * HOUR, nowMs: NOW, validityKind: 'until_next_release', validUntil: NOW + 100 * HOUR
    })).toEqual({
      ok: true, timelinessKind: 'standard', validityKind: 'until_next_release',
      validUntil: NOW + 100 * HOUR, capped: false, exempt: true
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', providerId: 'zodiac-ox', sourceRef: 'calendar-broadcast:x',
      eventAt: NOW - 2 * HOUR, nowMs: NOW, validityKind: 'duration', validityHours: 48
    })).toMatchObject({ ok: true, timelinessKind: 'standard', validityHours: 12, capped: true, exempt: false })
  })

  it('released-actual 沿用 3h：公布+3h 到期、timingUntil 压到 deadline；超窗拒绝；缺 anchor 拒绝', () => {
    const anchor = NOW - HOUR
    const deadline = anchor + RELEASED_ACTUAL_WINDOW_MS
    expect(applyCandidateValidityPolicy({
      pool: 'material', timelinessKind: 'released-actual', timelinessAnchorAt: anchor, nowMs: NOW,
      validityKind: 'none', timingUntil: deadline + 5 * HOUR
    })).toEqual({
      ok: true, timelinessKind: 'released-actual', validityKind: 'until_next_release',
      validUntil: deadline, timingUntil: deadline, capped: false, exempt: false
    })
    expect(applyCandidateValidityPolicy({
      pool: 'material', timelinessKind: 'released-actual', timelinessAnchorAt: NOW - 4 * HOUR, nowMs: NOW,
      validityKind: 'none'
    })).toEqual({ ok: false, reason: 'timeliness-expired', detail: 'released-actual-window-passed' })
    expect(applyCandidateValidityPolicy({
      pool: 'material', timelinessKind: 'released-actual', nowMs: NOW, validityKind: 'none'
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'timelinessAnchorAt' })
  })

  it('非法 timelinessKind / validityKind 拒绝；none 带 validUntil 拒绝', () => {
    expect(applyCandidateValidityPolicy({
      pool: 'material', nowMs: NOW, timelinessKind: 'bogus', validityKind: 'duration', validityHours: 12
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'timelinessKind' })
    expect(applyCandidateValidityPolicy({
      pool: 'material', nowMs: NOW, validityKind: 'bogus'
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'validityKind' })
    expect(applyCandidateValidityPolicy({
      pool: 'material', nowMs: NOW, validityKind: 'none', validUntil: NOW + HOUR
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'validUntil-none' })
  })
})

describe('§9.48.2 旧池清理判定共用纯函数', () => {
  it('超上限判定：duration>cap、until>anchor+cap、none；豁免/已公布实际值不超', () => {
    const base = { pool: 'material', providerId: 'zodiac-monkey', sourceRef: 'news:1', nowMs: NOW }
    expect(candidateValidityExceedsPolicyOf({
      ...base, eventAt: NOW - HOUR, validityKind: 'duration', validityHours: 24, validUntil: NOW + 23 * HOUR
    })).toBe(true)
    expect(candidateValidityExceedsPolicyOf({
      ...base, eventAt: NOW - HOUR, validityKind: 'duration', validityHours: 12, validUntil: NOW + 11 * HOUR
    })).toBe(false)
    expect(candidateValidityExceedsPolicyOf({
      ...base, sourcePublishedAt: NOW - HOUR, validityKind: 'until_next_release', validUntil: NOW + 20 * HOUR
    })).toBe(true)
    expect(candidateValidityExceedsPolicyOf({
      ...base, validityKind: 'none', validityHours: null, validUntil: null
    })).toBe(true)
    expect(candidateValidityExceedsPolicyOf({
      pool: 'view', providerId: 'zodiac-dog', sourceRef: 'analysis-run:x', eventAt: NOW - HOUR,
      validityKind: 'duration', validityHours: 48, validUntil: NOW + 47 * HOUR, nowMs: NOW
    })).toBe(false)
    expect(candidateValidityExceedsPolicyOf({
      ...base, timelinessKind: 'released-actual', eventAt: NOW - HOUR,
      validityKind: 'until_next_release', validUntil: NOW + 2 * HOUR
    })).toBe(false)
  })

  it('是否已超任何类别上限（anchor+7d<=now）；缺锚点不判定', () => {
    expect(candidateValidityBeyondAnyCapOf({ eventAt: NOW - 7 * 24 * HOUR, nowMs: NOW })).toBe(true)
    expect(candidateValidityBeyondAnyCapOf({ sourcePublishedAt: NOW - 7 * 24 * HOUR + 1, nowMs: NOW })).toBe(false)
    expect(candidateValidityBeyondAnyCapOf({ nowMs: NOW })).toBe(false)
  })
})
