import { describe, expect, it } from 'vitest'

import { createSignalEvidenceAdapter } from './signalEvidenceAdapter'
import { previousValuesOf } from './signalLedger'

describe('signal evidence adapter：把上一版 severity 带给修订判据', () => {
  it('keeps each queued entry severity and exposes it through previousValuesOf', () => {
    const adapter = createSignalEvidenceAdapter(() => ({
      signalCount: 1,
      signals: [{ dedupeKey: 'open-interest:liq-band-near:btc:2026-12-27T00:00:00.000Z', severity: 'medium', values: { distancePct: 2.4 } }]
    }))
    const parsed = adapter.parse('queued', '{}')
    expect(parsed).toMatchObject({ kind: 'queued', signals: [{ severity: 'medium', values: { distancePct: 2.4 } }] })
    expect(previousValuesOf('{}', adapter)).toEqual({
      values: { distancePct: 2.4 },
      severity: 'medium'
    })
  })
})
