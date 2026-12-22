import { describe, expect, it } from 'vitest'

import { readStablecoinRefreshState, stablecoinRefreshLogMessage } from './stablecoinRefreshLog'

describe('stablecoin refresh log content', () => {
  it('reports the refresh state, the written flag and the observed days', () => {
    expect(stablecoinRefreshLogMessage({
      state: 'updated',
      verifiedAt: '2026-12-19T00:00:00.000Z',
      lastDays: [
        { tradingDate: '2026-12-18', totalUsd: 100 },
        { tradingDate: '2026-12-19', totalUsd: 101 }
      ],
      responseHeaders: { etag: 'v1' }
    })).toBe('Stablecoin refresh: state=updated wrote=yes verifiedAt=2026-12-19T00:00:00.000Z lastDays=2026-12-18:100,2026-12-19:101 etag=v1.')
  })

  it('records unrecorded for missing fields and unknown for an unrecognized state instead of guessing', () => {
    expect(readStablecoinRefreshState(undefined)).toBe('unknown')
    expect(readStablecoinRefreshState({ state: '' })).toBe('unknown')
    expect(stablecoinRefreshLogMessage({ state: 'unchanged' })).toBe('Stablecoin refresh: state=unchanged wrote=no verifiedAt=unrecorded lastDays=unrecorded.')
  })
})
