import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import type { CockpitExtraState, CockpitLiquidationOrderView } from '@capabilities/derivatives/ui'
import { cockpitVerdictLine } from '@capabilities/derivatives/ui'

/**
 * 强平判定那一行（2026-12-10 从独立段挪进抽屉页头；用户：「单独给他一趴好蠢」）。
 *
 * 三种说法互斥、同一处只出现一句：
 * - 有样本：`近 24 小时：N 次 · 最大单笔 $X`（数由样本真算，不写死）；
 * - 确实没有：`0 次`；
 * - 读不到：`未接`（不是 0 次——0 表示「确实没有」，两件事不许混）。
 *
 * 页头里不再单开一段：段数与段顺序由 `cockpitDrawerNav.test.tsx` 钉住（9 段、无 liquidation）。
 */
const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const AS_OF = '2026-12-09T05:45:00.000Z'

/** 读到的那一份：`state: 'available'` + 样本。 */
const available = (value: readonly CockpitLiquidationOrderView[]): CockpitExtraState<readonly CockpitLiquidationOrderView[]> => ({
  state: 'available', asOf: AS_OF, stale: false, value
})

const row = (minutesAgo: number, volUsd: number): CockpitLiquidationOrderView => ({
  createdAt: new Date(Date.parse(AS_OF) - minutesAgo * 60_000).toISOString(),
  side: 'long', price: 45_000, qtyBase: 0.1, volUsd, cexname: 'Binance'
})

const nowMs = Date.parse(AS_OF)

describe('强平判定一行：24 小时窗口、数与「没有 / 读不到」分开', () => {
  it('没有样本：写「0 次」，不写「未接」', () => {
    const line = cockpitVerdictLine(available([]), DRAWER, nowMs)
    expect(line).toBe(DRAWER.verdictZero)
    expect(line).not.toContain(DRAWER.notConnected)
  })

  it('读不到：写「未接」，不写 0 次', () => {
    const line = cockpitVerdictLine({ state: 'unavailable', asOf: AS_OF } as never, DRAWER, nowMs)
    expect(line).toBe(DRAWER.notConnected)
    expect(line).not.toContain(DRAWER.verdictZero)
  })

  it('命中：次数与最大单笔都由样本算出来', () => {
    const line = cockpitVerdictLine(available([row(30, 1_200_000), row(120, 4_200_000), row(600, 900_000)]), DRAWER, nowMs)
    expect(line).toContain('3')
    expect(line).toContain('$4.2M')
  })

  it('24 小时窗口外的样本不算（25 小时前的那一笔不许进次数与最大单笔）', () => {
    const line = cockpitVerdictLine(available([row(60, 1_000_000), row(25 * 60, 9_900_000)]), DRAWER, nowMs)
    expect(line).toContain('1')
    expect(line).toContain('$1.0M')
    expect(line).not.toContain('$9.9M')
  })

  it('没有这份源：整行不写（不编 0 次）', () => {
    expect(cockpitVerdictLine(undefined, DRAWER, nowMs)).toBeUndefined()
  })
})
