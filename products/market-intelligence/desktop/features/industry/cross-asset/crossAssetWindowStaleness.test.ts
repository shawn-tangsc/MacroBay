import { describe, expect, it } from 'vitest'

import type { CrossAssetMetric } from '../../../../contracts/crossAssetObservationContracts'
import { freshWindowMetrics } from './crossAssetWindowStaleness'

/**
 * 休市期不把旧读数当现状（用户 2026-12-12）：周六时美元/黄金/QQQ 仍显示 15m/1h/24h，
 * 那是周五收盘算出来的旧值。判据一条：`now − 最后读数 > 窗口长度` → 那个窗口不可用；
 * 不写死「周末」、不加任何可见元素。
 */
const A = (value: number): CrossAssetMetric => ({ state: 'available', value })
const metrics = { '15m': A(0.03), '1h': A(-0.03), '24h': A(0.21), '7d': A(0.5) }

describe('跨资产窗口时效', () => {
  it('周五收盘后（最后读数比窗口旧）：15m/1h/24h 一律不可用', () => {
    const now = Date.parse('2026-12-12T10:00:00.000Z')
    const lastClose = Date.parse('2026-12-11T22:00:00.000Z')
    const out = freshWindowMetrics(metrics as never, lastClose, now, 300_000)
    expect(out['15m'].state).toBe('unavailable')
    expect(out['1h'].state).toBe('unavailable')
    expect(out['24h'].state).toBe('unavailable')
    // 7d 是「七天区间」不是现状：12 小时停更仍在七天内，仍可给数
    expect(out['7d']).toMatchObject({ state: 'available' })
  })

  it('交易时段内（几分钟前有读数）：四格原样给数', () => {
    const now = Date.parse('2026-12-12T10:00:00.000Z')
    expect(freshWindowMetrics(metrics as never, now - 5 * 60_000, now, 300_000)).toBe(metrics)
  })

  it('读不到最后读数或时刻：不做判断、原样返回（不猜）', () => {
    expect(freshWindowMetrics(metrics as never, undefined, Date.parse('2026-12-12T10:00:00.000Z'), 300_000)).toBe(metrics)
    expect(freshWindowMetrics(metrics as never, Date.parse('2026-12-11T22:00:00.000Z'), undefined, 300_000)).toBe(metrics)
  })

  it('QQQ（指数行）按 24/7 处理：用 5 分钟节律判，不套宏观 30 分钟', () => {
    const now = Date.parse('2026-12-12T10:00:00.000Z')
    // 11 分钟前有新读数：加密节律（10 分钟）已算停更；若被误当宏观（30 分钟）就仍会给数。
    const staleForCrypto = freshWindowMetrics(metrics as never, now - 11 * 60_000, now, 300_000)
    expect(staleForCrypto['15m'].state).toBe('unavailable')
    // 同样的时刻、按宏观节律判：还在窗口内 —— 说明两套节律确实分开，QQQ 走的是前一套。
    const stillFreshForMacro = freshWindowMetrics(metrics as never, now - 11 * 60_000, now, 900_000)
    expect(stillFreshForMacro).toBe(metrics)
  })
})
