import { describe, expect, it } from 'vitest'
import { crossAssetStatusLightTone } from './crossAssetStatusLightTone'

/**
 * 卡头警告灯四档（用户 2026-12-09）。判据的重点是「**看行级状态**」：
 * 有数据不等于可信——任意一行读失败就该是 bad，而不是因为别的行还有数就报 ok。
 */
const rows = (states: Record<string, string>) => ({
  rowIds: Object.keys(states),
  rowStateOf: (id: string) => states[id]
})
const base = { contractMismatch: false, stale: false, channelUnavailable: false }

describe('卡头警告灯的四档', () => {
  it('任意一行读失败 → bad（即使其余行都读到了）', () => {
    expect(crossAssetStatusLightTone({ ...base, ...rows({ index: 'readable', dxy: 'unreadable', gold: 'readable', btc: 'readable', eth: 'readable' }) }))
      .toBe('bad')
  })

  it('契约对不上（整表画不出来）→ bad', () => {
    expect(crossAssetStatusLightTone({ ...base, contractMismatch: true, ...rows({ index: 'readable' }) })).toBe('bad')
  })

  it('都读到了但带的是旧数据 → warn', () => {
    expect(crossAssetStatusLightTone({ ...base, stale: true, ...rows({ index: 'readable', dxy: 'readable' }) })).toBe('warn')
  })

  it('通道没接 → muted（读者要做的是去接线，不是等重试）', () => {
    expect(crossAssetStatusLightTone({ ...base, channelUnavailable: true, ...rows({ index: 'disabled', dxy: 'disabled' }) })).toBe('muted')
  })

  it('全行未启用 → muted', () => {
    expect(crossAssetStatusLightTone({ ...base, ...rows({ index: 'disabled', dxy: 'disabled', gold: 'disabled' }) })).toBe('muted')
  })

  it('都读到、数据是新的 → ok', () => {
    expect(crossAssetStatusLightTone({ ...base, ...rows({ index: 'readable', dxy: 'readable', gold: 'readable', btc: 'readable', eth: 'readable' }) }))
      .toBe('ok')
  })
})
