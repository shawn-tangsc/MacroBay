import { describe, expect, it } from 'vitest'

import {
  RATIO_BOX_PADDING, RATIO_GAP_BREAK_MS, RATIO_SERIES_STYLE, RATIO_Y_LABEL_MIN_GAP, ratioPlot
} from './positioningRatioModel'

const box = { width: 900, height: 160, padding: RATIO_BOX_PADDING }
const hour = 3_600_000
const start = Date.parse('2026-12-01T00:00:00.000Z')
const at = (index: number) => new Date(start + index * hour).toISOString()

function result(overrides: Partial<Record<'topPositions' | 'topAccounts' | 'allAccounts', { observedAt: string; ratio: number }[]>> = {}) {
  const line = (base: number) => Array.from({ length: 6 }, (_, index) => ({ observedAt: at(index), ratio: base + index / 100 }))
  return {
    state: 'available' as const,
    asOf: at(5),
    asset: 'btc' as const,
    barMs: hour,
    windowMs: 7 * 24 * hour,
    points: {
      topPositions: overrides.topPositions ?? line(1.6),
      topAccounts: overrides.topAccounts ?? line(2.1),
      allAccounts: overrides.allAccounts ?? line(1.9)
    }
  }
}

describe('多空比三条线的几何', () => {
  it('三条线各自一段，平衡线落在画布内', () => {
    const plot = ratioPlot(result(), box)
    expect(plot.segments.topPositions).toHaveLength(1)
    expect(plot.segments.topAccounts).toHaveLength(1)
    expect(plot.segments.allAccounts).toHaveLength(1)
    // 1.0 一定在 y 轴范围里，平衡线才不会画到轴外。
    expect(plot.domain.min).toBeLessThanOrEqual(1)
    expect(plot.domain.max).toBeGreaterThanOrEqual(1)
    expect(plot.balanceY).toBeGreaterThan(box.padding.top)
    expect(plot.balanceY).toBeLessThan(box.height - box.padding.bottom)
  })

  it('缺口处断开，不连成一条假直线', () => {
    // 中间空掉 12 小时（> 两个桶）：必须断成两段。
    const holed = [
      { observedAt: at(0), ratio: 1.6 },
      { observedAt: at(1), ratio: 1.61 },
      { observedAt: at(14), ratio: 1.7 },
      { observedAt: at(15), ratio: 1.71 }
    ]
    const plot = ratioPlot(result({ topPositions: holed }), box)
    expect(RATIO_GAP_BREAK_MS).toBe(2 * hour)
    expect(plot.segments.topPositions).toHaveLength(2)
  })

  it('刻度正好五个，首末取数据的首末', () => {
    const plot = ratioPlot(result(), box)
    expect(plot.ticks).toHaveLength(5)
    expect(plot.ticks[0]!.at).toBe(at(0))
    expect(plot.ticks[4]!.at).toBe(at(5))
    // 横轴落在左右内边距之间。
    expect(plot.ticks[0]!.x).toBeCloseTo(box.padding.left, 5)
    expect(plot.ticks[4]!.x).toBeCloseTo(box.width - box.padding.right, 5)
  })

  it('图例顺序即主次顺序，色值只引用已进色板的 token', () => {
    expect(RATIO_SERIES_STYLE.map((style) => style.id)).toEqual(['topPositions', 'topAccounts', 'allAccounts'])
    expect(RATIO_SERIES_STYLE[0]!.strokeWidth).toBe(2)
    expect(RATIO_SERIES_STYLE[0]!.dash).toBeUndefined()
    expect(RATIO_SERIES_STYLE[1]!.dash).toBeDefined()
    for (const style of RATIO_SERIES_STYLE) {
      expect(style.colorVar).toMatch(/^var\(--ratio-[123]\)$/)
    }
  })

  it('图例样张的线型档三种各不相同（点线≠虚线，色弱读者靠它分辨）', () => {
    expect(RATIO_SERIES_STYLE.map((style) => style.dashStyle)).toEqual(['solid', 'dot', 'dash'])
    // 样张档与线上真实的 dasharray 同源：点线是 2 3、虚线是 7 3。
    expect(RATIO_SERIES_STYLE[1]!.dash).toBe('2 3')
    expect(RATIO_SERIES_STYLE[2]!.dash).toBe('7 3')
  })

  it('给三档 y 读数：只标 1.0 读者读不出某条线现在是 1.65 还是 2.13', () => {
    const plot = ratioPlot(result(), box)
    expect(plot.valueTicks).toHaveLength(3)
    const [top, middle, bottom] = plot.valueTicks
    // 上中下：y 递增（SVG 上小下大），标签是 domain 的边与中点。
    expect(top!.y).toBeLessThan(middle!.y)
    expect(middle!.y).toBeLessThan(bottom!.y)
    expect(Number(top!.label)).toBeCloseTo(plot.domain.max, 2)
    expect(Number(bottom!.label)).toBeCloseTo(plot.domain.min, 2)
    expect(Number(middle!.label)).toBeCloseTo((plot.domain.max + plot.domain.min) / 2, 2)
  })

  it('y 标签互不重叠（>= 14px），且 1.0 那条基准永远在', () => {
    // 用户真机：`1.0` 与 `0.66` 叠在一起，两个都读不出。
    const plot = ratioPlot(result(), box)
    const balance = plot.yLabels.filter((label) => label.kind === 'balance')
    expect(balance).toHaveLength(1)
    const ordered = [...plot.yLabels].sort((left, right) => left.y - right.y)
    for (let index = 1; index < ordered.length; index += 1) {
      expect(ordered[index]!.y - ordered[index - 1]!.y).toBeGreaterThanOrEqual(RATIO_Y_LABEL_MIN_GAP)
    }
  })

  it('数据贴着 1.0 时也先保 1.0：数值档让位，基准不被遮', () => {
    const flat = ratioPlot({
      ...result(),
      points: {
        topPositions: [{ observedAt: at(0), ratio: 1.001 }],
        topAccounts: [{ observedAt: at(0), ratio: 1.002 }],
        allAccounts: [{ observedAt: at(0), ratio: 1.003 }]
      }
    }, box)
    expect(flat.yLabels.some((label) => label.kind === 'balance')).toBe(true)
    // 贴着 1.0 时照样不许有两团墨：任意两条的 y 差仍 >= 14。
    const ordered = [...flat.yLabels].sort((left, right) => left.y - right.y)
    for (let index = 1; index < ordered.length; index += 1) {
      expect(ordered[index]!.y - ordered[index - 1]!.y).toBeGreaterThanOrEqual(RATIO_Y_LABEL_MIN_GAP)
    }
  })

  it('注入 6.69 尖点后轴不被撑开，三条线的像素跨度 >= 图高 40%', () => {
    // 真机：ETH 三条线正常在 1.6–2.4，大户账户比冲到一个 6.69，纵轴被撑到 6.69、三条线压平。
    const spiked = {
      ...result(),
      points: {
        // 照真数据形状：大户账户比这一条本身就在 2.2–5.0 之间晃，最后再冲一个 6.69 的尖点。
        topPositions: Array.from({ length: 40 }, (_, index) => ({ observedAt: at(index), ratio: 1.7 + index / 500 })),
        topAccounts: [
          ...Array.from({ length: 39 }, (_, index) => ({ observedAt: at(index), ratio: 2.2 + (index / 39) * 2.8 })),
          { observedAt: at(39), ratio: 6.69 }
        ],
        allAccounts: Array.from({ length: 40 }, (_, index) => ({ observedAt: at(index), ratio: 1.6 + index / 600 }))
      }
    }
    const plot = ratioPlot(spiked, box)
    const sorted = [...spiked.points.topPositions, ...spiked.points.topAccounts, ...spiked.points.allAccounts]
      .map((point) => point.ratio).sort((left, right) => left - right)
    const p98 = sorted[Math.round(0.98 * (sorted.length - 1))]!
    expect(plot.domain.max).toBeLessThanOrEqual(Math.max(p98 * 1.1, 1.1))
    // 1.0 基准始终在 domain 内。
    expect(plot.domain.min).toBeLessThanOrEqual(1)
    expect(plot.domain.max).toBeGreaterThanOrEqual(1)
    // 三条线在垂直方向的像素跨度 >= 图高 40%（改前被压在最下面 20%）。
    // 三条线的典型读数（真数据：1.6 / 2.3 / 4.9）。
    const ys = [1.6, 2.3, 4.9].map((ratio) => {
      const span = plot.domain.max - plot.domain.min
      const top = box.padding.top
      const bottom = box.height - box.padding.bottom
      return bottom - ((ratio - plot.domain.min) / span) * (bottom - top)
    })
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThanOrEqual(box.height * 0.4)
    // 尖点不撑轴，但被标出来（贴边）。
    expect(plot.outliers.some((outlier) => outlier.ratio === 6.69)).toBe(true)
  })

  it('每个时间点都能被悬停读到：samples 带三条线的值与 y', () => {
    const plot = ratioPlot(result(), box)
    expect(plot.samples.length).toBeGreaterThan(0)
    const sample = plot.samples[0]!
    expect(sample.values.topPositions).toBeCloseTo(1.6, 5)
    // 比值越小、y 越大（SVG 上小下大）。
    expect(sample.y.topPositions!).toBeGreaterThan(sample.y.allAccounts!)
  })
})
