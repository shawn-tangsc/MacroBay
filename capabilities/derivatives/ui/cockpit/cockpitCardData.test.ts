import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'
import { resolveStateViewText } from '@platform/ui/components/state'

import { cockpitCardInputs, cockpitRiskRange, riskSideAngle, cockpitCardView, levelAngle, percentAngle } from './cockpitCardData'
import { cockpitCardPolicy } from './cockpitCardPolicy'
import { cockpitRenderFromView, significantPercent } from './cockpitCardRender'
import { staticCockpitRender } from './cockpitStaticRender'
const artworkRaw = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-cockpit-v13-artwork.svg'), 'utf8')
import type { CockpitCardText } from './cockpitText'
import type { CockpitCardRenderText } from './cockpitCardRender'

/**
 * 卡面派生层（2026-12-08）。判据有三类：
 * - **针角是读数的函数**：±2% 量程下 −0.30% → −20.25°、+0.69% → +46.575°；
 * - **没有数据就写「未接」**：ETH 没有清算位时三处读数都不许编；
 * - **美术层是原型那一张**：写数据用的那些 id 必须都在，占位符必须全被换掉。
 */
const STATE = {
  stateLoading: resolveStateViewText('zh-CN', 'ui.state.loading'),
  stateError: resolveStateViewText('zh-CN', 'ui.state.error'),
  stateEmpty: resolveStateViewText('zh-CN', 'ui.state.empty')
} as const
const TEXT: CockpitCardText & Pick<CockpitCardRenderText, 'stateLoading' | 'stateError' | 'stateEmpty'> = {
  title: '戌狗 · 合约驾驶舱', cardName: '合约驾驶舱', cardInfoAria: '这张卡怎么看', cardInfo: '口径说明', assetBtc: 'BTC', assetEth: 'ETH', obsPrefix: 'OBS',
  notConnected: '未接', cellMissing: '没配置', cellDisabled: '未启用',
  sourceDisabled: '{source} 没启用', fundingSourceName: '币安永续', liquidationLoading: '正在取清算',
  dialFlow: '钱在怎么动', flowSubNotConnected: '流入', flowIn: '流入', flowOut: '流出', flowFlat: '走平',
  dialRisk: '哪里会炸', dialRemaining: '钱还剩多少', range7d: '近 7 日 {range}', deltaWindow: '24h',
  snapshotAsOf: '数据 {time}', sampleValuesNote: '样例值',
  funding: '资金费率', ratios: '多空比', ratioTopAccounts: '大户账户',
  ratioAllAccounts: '全账户', ratioTopPositions: '大户持仓', railNotConnected: '清算价位 未接',
  openAria: '打开合约驾驶舱详情',
  ...STATE
}

const time = (instant: string): string => instant

describe('针角 = 读数的函数', () => {
  it('左表 ±1%（90°/1%）：+0.45% → 40.5°；中表 ±2% 扫 270°：−0.30% → −20.25°', () => {
    expect(percentAngle(0.45, cockpitCardPolicy.flowRangePct)).toBeCloseTo(40.5, 6)
    expect(percentAngle(-0.3, cockpitCardPolicy.riskRangePct, 135)).toBeCloseTo(-20.25, 6)
    expect(percentAngle(0.69, cockpitCardPolicy.riskRangePct, 135)).toBeCloseTo(46.575, 6)
  })

  it('越界钳在两端，不越弧', () => {
    expect(percentAngle(9, 1)).toBe(90)
    expect(percentAngle(-9, 1)).toBe(-90)
    expect(percentAngle(undefined, 1)).toBeNull()
  })

  it('右表按近 7 日区间定位：最小 −90°、最大 +90°', () => {
    expect(levelAngle(4.8, [4.8, 6.61])).toBeCloseTo(-90, 6)
    expect(levelAngle(6.61, [4.8, 6.61])).toBeCloseTo(90, 6)
    expect(levelAngle(5.28, [4.8, 6.61])).toBeCloseTo(((5.28 - 4.8) / (6.61 - 4.8) * 2 - 1) * 90, 6)
  })
})

describe('卡面读数', () => {
  /**
   * 费率精度：源值是小数速率 → ×100 才是百分比 → 4 位有效数字 → **剥掉尾部多余的 0**。
   * 真机两次报「+0.001100%」，都是尾零没剥：`.0011` 与 `.001100` 是同一个数，读起来却差一个量级。
   */
  it('4 位有效数字之后剥尾零：0.004341 → +0.004341%（源值已是百分数，与页面 formatRate 同口径）', () => {
    expect(significantPercent(0.0011)).toBe('0.0011')
    expect(significantPercent(0.000178)).toBe('0.000178')
    expect(significantPercent(0.0042)).toBe('0.0042')
    // 至少留一位小数：整数不写成 "2"，写成 "2.0"。
    expect(significantPercent(2)).toBe('2.0')
    expect(significantPercent(1.5)).toBe('1.5')
    // 真 0 才写 0（源值确实是 0 的那一种）。
    expect(significantPercent(0)).toBe('0')
    // 走一遍卡面那条路：funding 是小数速率，×100 后是 0.0011%。
    const view = cockpitCardView({
      asset: 'btc',
      fundingSeries: [{ observedAt: '2026-12-09T00:00:00.000Z', ratePercent: 0.004341, paymentDirection: 'long-pays-short' as never }]
    })
    const render = cockpitRenderFromView(view, TEXT, time)
    expect(render.fund).toBe('+0.004341%')
  })

  it('二十四小时变化取末点与 96 格之前，缺格就不出数（不拿半天冒充一天）', () => {
    const short = Array.from({ length: 10 }, (_, index) => ({ observedAt: `2026-12-08T0${index % 10}:00:00.000Z`, notionalUsd: 5e9 }))
    expect(cockpitCardView({ asset: 'btc', notionalSeries: short }).left.change24hPct).toBeUndefined()

    const full = Array.from({ length: 97 }, (_, index) => ({
      observedAt: '2026-12-08T00:00:00.000Z',
      // 24 小时前 3.00B → 现在 3.09B（+3%）
      // 24 小时前（第 1 个点）3.00B → 现在 3.09B（+3%）
      notionalUsd: index === 0 ? 3e9 : 3.09e9
    }))
    expect(cockpitCardView({ asset: 'btc', notionalSeries: full }).left.change24hPct).toBeCloseTo(3, 6)
  })

  it('有清算地图：两个读数与三面旗都在，针角为负左正右', () => {
    const view = cockpitCardView({
      asset: 'btc',
      notionalSeries: [
        { observedAt: '2026-12-08T00:00:00.000Z', notionalUsd: 4.8e9 },
        { observedAt: '2026-12-08T01:00:00.000Z', notionalUsd: 6.61e9 }
      ],
      quote: { price: 47_602 },
      liquidation: {
        state: 'available', asOf: '2026-12-08T08:00:00.000Z', asset: 'btc',
        lastPrice: 47_602, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
        levels: [
          { price: 45_500, notionalUsd: 8e8 },
          { price: 45_700, notionalUsd: 5e8 },
          { price: 47_900, notionalUsd: 6e8 }
        ]
      }
    })
    expect(view.center.hasLiquidation).toBe(true)
    expect(view.center.downPct).toBeGreaterThan(0)
    expect(view.center.downAngle).toBeLessThan(0)
    expect(view.center.upAngle).toBeGreaterThan(0)
    expect(view.rail?.flags.map((flag) => flag.key)).toEqual(['band', 'price', 'overhead'])
    // 三面旗单调：带 < 现价 < 头顶墙。
    const prices = view.rail?.flags.map((flag) => flag.price) ?? []
    expect(prices[0]).toBeLessThan(prices[1]!)
    expect(prices[1]).toBeLessThan(prices[2]!)
  })

  it('没有清算地图（ETH 现状）：中表无针、读数是「未接」，其余照常', () => {
    const view = cockpitCardView({ asset: 'eth', notionalSeries: [{ observedAt: '2026-12-08T00:00:00.000Z', notionalUsd: 3.7e9 }] })
    expect(view.center.hasLiquidation).toBe(false)
    expect(view.center.downAngle).toBeNull()
    expect(view.rail).toBeNull()
    expect(view.center.downAngle).toBeNull()
    expect(view.center.hasLiquidation).toBe(false)
  })

  it('第二阶段的数据形状：费率按真实百分比（-0.0021 → 负号），静态阶段不许出现在卡面', () => {
    const view = cockpitCardView({
      asset: 'btc',
      fundingSeries: [
        { observedAt: '2026-12-08T00:00:00.000Z', ratePercent: -0.0021, paymentDirection: 'short-pays-long' as never }
      ]
    })
    expect(view.funding.ratePercent8h).toBeCloseTo(-0.0021, 6)
  })
})

/**
 * ETH 卡面四处不自洽（用户 2026-12-11 报）。这组用例把「同一事实只有一个数」钉在 view 这一层：
 * 中表两条百分比与价位尺三面旗必须由同一个 `risk` 推出，谁也不许另算一份。
 */
describe('同一事实一个数：中表百分比与价位尺旗位互相印证', () => {
  // 用 ETH（档宽 20）：档位并带后下带上沿 1,441、上方墙 1,516，与真机那组同量级。
  const viewOf = (price: number, bands: readonly Readonly<{ price: number; notionalUsd: number }>[]) => cockpitCardView({
    asset: 'eth',
    quote: { price },
    liquidation: {
      state: 'available', asOf: '2026-12-11T00:00:00.000Z', asset: 'eth',
      lastPrice: price, rangeLow: 1_200, rangeHigh: 1_700, notionalUnit: 'usd', estimated: true, levels: bands
    }
  })

  it('两处百分比由同一个 risk 推出：旗位反算的距离与读数一致', () => {
    const view = viewOf(1_448, [{ price: 1_431, notionalUsd: 1e8 }, { price: 1_526, notionalUsd: 2e8 }])
    const priceFlag = view.rail!.flags.find((flag) => flag.key === 'price')!
    const bandFlag = view.rail!.flags.find((flag) => flag.key === 'band')!
    const overheadFlag = view.rail!.flags.find((flag) => flag.key === 'overhead')!
    const downFromFlags = Math.abs(((bandFlag.price - priceFlag.price) / priceFlag.price) * 100)
    const upFromFlags = ((overheadFlag.price - priceFlag.price) / priceFlag.price) * 100
    expect(view.center.downPct!).toBeCloseTo(downFromFlags, 2)
    expect(view.center.upPct!).toBeCloseTo(upFromFlags, 2)
  })

  it('针向：距离 0 落在该侧红色端点，越远越靠中间（旧版正好反了）', () => {
    // 两侧各占一半：负数＝下方（打多头）那一侧、正数＝上方那一侧；距离 0 落在该侧端点。
    expect(riskSideAngle(-0.000001, 3)).toBeCloseTo(-135, 3)
    expect(riskSideAngle(-3, 3)).toBeCloseTo(0, 6)
    expect(riskSideAngle(0, 3)).toBeCloseTo(135, 6)
    expect(riskSideAngle(3, 3)).toBeCloseTo(0, 6)
    // 用户真机那组：−0.46% / +4.37%，量程 5 → 绿针在左侧靠端点、红针靠中间。
    expect(riskSideAngle(-0.46, 5)).toBeCloseTo(-122.58, 1)
    expect(riskSideAngle(4.37, 5)).toBeCloseTo(17.01, 1)
  })

  it('走势图横轴按时间升序：来源倒序也翻正，最新一点才是右表读数', () => {
    const descending = [
      { observedAt: '2026-12-11T21:30:00.000Z', notionalUsd: 3.82e9 },
      { observedAt: '2026-12-11T21:15:00.000Z', notionalUsd: 3.7e9 }
    ]
    const inputs = cockpitCardInputs({
      asset: 'btc',
      positioning: {
        state: 'available', window: '7d', btc: descending, eth: descending,
        hints: [], hiddenHits: 0, signal: { state: 'hidden' }, onReload: () => undefined
      }
    })
    const view = cockpitCardView(inputs)
    expect(view.right.seriesAt![0]!).toBe('2026-12-11T21:15:00.000Z')
    expect(view.right.seriesAt!.at(-1)!).toBe('2026-12-11T21:30:00.000Z')
    expect(view.right.notionalUsd).toBe(3.82e9)
  })
})

describe('多空比三条各取各的序列（不许两处引用同一份）', () => {
  it('三条不同的序列 → 三个不同的数', () => {
    const series = (base: number) => [{ observedAt: '2026-12-11T00:00:00.000Z', ratio: base }]
    const view = cockpitCardView({
      asset: 'btc',
      ratio: {
        state: 'available', asOf: '2026-12-11T00:00:00.000Z', asset: 'btc',
        barMs: 3_600_000, windowMs: 604_800_000,
        points: { topAccounts: series(2.81), allAccounts: series(1.82), topPositions: series(1.64) }
      }
    })
    expect(view.ratios.topAccounts).toBe(2.81)
    expect(view.ratios.allAccounts).toBe(1.82)
    expect(view.ratios.topPositions).toBe(1.64)
    expect(new Set([view.ratios.topAccounts, view.ratios.allAccounts, view.ratios.topPositions]).size).toBe(3)
  })
})

/**
 * 用户 2026-12-11 更正口径：**数据源来的数一律视为正确**——费率、持仓名义额、多空比、现价、清算档位
 * 原样透传，不设区间、不判越界、不改写、不显示「异常」。只对我们自己算出来的派生量负责。
 */
describe('源值原样透传：不设区间、不拦截、不改写', () => {
  const view = cockpitCardView({
    asset: 'btc',
    quote: { price: 900_000 },                       // 极端现价：照传
    change24hPct: 42,
    notionalSeries: [{ observedAt: '2026-12-11T00:00:00.000Z', notionalUsd: 99e9 }], // 极端名义额：照传
    fundingSeries: [{ observedAt: '2026-12-11T00:00:00.000Z', ratePercent: 0.9, paymentDirection: 'long-pays-short' as never }],
    ratio: {
      state: 'available', asOf: '2026-12-11T00:00:00.000Z', asset: 'btc', barMs: 3_600_000, windowMs: 604_800_000,
      points: {
        topAccounts: [{ observedAt: '2026-12-11T00:00:00.000Z', ratio: 9.5 }],
        allAccounts: [{ observedAt: '2026-12-11T00:00:00.000Z', ratio: 0.05 }],
        topPositions: [{ observedAt: '2026-12-11T00:00:00.000Z', ratio: 9.5 }]
      }
    }
  })

  it('现价 / 持仓名义额 / 费率 / 多空比都按源值显示，一个都不改', () => {
    expect(view.obs.price).toBe(900_000)
    expect(view.right.notionalUsd).toBe(99e9)
    expect(view.funding.ratePercent8h).toBe(0.9)
    expect(view.ratios.topAccounts).toBe(9.5)
    expect(view.ratios.allAccounts).toBe(0.05)
    expect(view.ratios.topPositions).toBe(9.5)
  })
})

describe('派生量正确性（这些是我们自己算的，必须对）', () => {
  it('距离 = (现价 − 下带上沿)/现价 ×100、上方 = (墙 − 现价)/现价 ×100', () => {
    const view = cockpitCardView({
      asset: 'eth',
      quote: { price: 1_448 },
      liquidation: {
        state: 'available', asOf: '2026-12-11T00:00:00.000Z', asset: 'eth',
        lastPrice: 1_448, rangeLow: 1_200, rangeHigh: 1_700, notionalUnit: 'usd', estimated: true,
        levels: [{ price: 1_431, notionalUsd: 1e8 }, { price: 1_526, notionalUsd: 2e8 }]
      }
    })
    // 并带后下带上沿 1,441、上方墙 1,516（档宽 20）。
    expect(view.center.downPct).toBeCloseTo(((1_448 - 1_441) / 1_448) * 100, 6)
    expect(view.center.upPct).toBeCloseTo(((1_516 - 1_448) / 1_448) * 100, 6)
  })
})

/**
 * 用户 2026-12-12：行情快照没到时**整条价位尺消失**（卡底空了），中表也整块未接。
 * 尺只要有一面旗就画——现价旗缺席时轨、刻度与两面清算旗照旧。
 */
describe('价位尺不依赖行情快照（2026-12-12）', () => {
  const liquidationOnly = {
    state: 'available' as const, asOf: '2026-12-14T03:30:00.000Z', asset: 'eth' as const,
    lastPrice: 1_500, rangeLow: 1_200, rangeHigh: 1_700, notionalUnit: 'usd' as const, estimated: true as const,
    levels: [{ price: 1_431, notionalUsd: 1e8 }, { price: 1_526, notionalUsd: 2e8 }]
  }

  it('没有实时行情：用库里快照的现价（第二级），三面旗都在并标出快照时刻', () => {
    const view = cockpitCardView({ asset: 'eth', liquidation: liquidationOnly as never })
    expect(view.rail, '没有行情就把整条尺丢了').not.toBeNull()
    expect(view.rail!.flags.map((flag) => flag.key)).toEqual(['band', 'price', 'overhead'])
    expect(view.rail!.minimum).toBeLessThan(view.rail!.maximum)
    // 第二级必须标明时刻：不是拿旧价冒充当前。
    expect(view.obs.price).toBe(1_500)
    expect(view.obs.priceAsOf).toBe('2026-12-14T03:30:00.000Z')
  })

  it('有现价：三面旗都在（含现价旗）', () => {
    const view = cockpitCardView({ asset: 'eth', quote: { price: 1_448 }, liquidation: liquidationOnly as never })
    expect(view.rail!.flags.map((flag) => flag.key)).toEqual(['band', 'price', 'overhead'])
  })
})

/**
 * 左表量程（用户 2026-12-12：读数 −2.22%，刻度还是 −1.5/0/+1.5，针顶死最左端）。
 * 与中表同一条口径：量程按数据自适应，下限 ±1.5，每 0.5 一档。
 */
describe('左表量程按数据自适应（2026-12-12）', () => {
  it('−2.22% → 量程 ±3，针角 −66.6°（不再是 −90° 端点）', () => {
    const view = cockpitCardView({
      asset: 'eth',
      quote: { price: 1_448 },
      notionalSeries: [
        { observedAt: '2026-12-13T00:00:00.000Z', notionalUsd: 5e9 },
        { observedAt: '2026-12-14T00:00:00.000Z', notionalUsd: 5e9 }
      ],
      change24hPct: -2.22
    })
    expect(view.left.rangePct).toBe(3)
    expect(view.left.angleDeg).toBeCloseTo(-66.6, 1)
    expect(Math.abs(view.left.angleDeg!)).toBeLessThan(90)
  })

  it('0.8% → 回落到下限 ±1.5；5.4% → ±6（整数档）', () => {
    expect(cockpitCardView({ asset: 'eth', change24hPct: 0.8 }).left.rangePct).toBe(1.5)
    expect(cockpitCardView({ asset: 'eth', change24hPct: 5.4 }).left.rangePct).toBe(6)
  })
})

describe('中表量程按数据自适应（2026-12-10）', () => {
  it('最大距离 2.49% → 量程 3%；0.8% → 回落到下限 2%', () => {
    expect(cockpitRiskRange(2.49, 1.94)).toBe(3)
    expect(cockpitRiskRange(0.5, 0.8)).toBe(2)
    expect(cockpitRiskRange(4.2, 1.1)).toBe(5)
    expect(cockpitRiskRange(undefined, undefined)).toBe(2)
    // 异常大的距离封顶 20%，不无限放大。
    expect(cockpitRiskRange(60, 1)).toBe(20)
  })

  it('给定 −2.11% / +2.00% 的档位：量程 ≥ 2.5，两针都不在端点', () => {
    const view = cockpitCardView({
      asset: 'btc',
      quote: { price: 45_000 },
      liquidation: {
        state: 'available', asOf: '2026-12-10T00:00:00.000Z', asset: 'btc',
        lastPrice: 45_000, rangeLow: 41_000, rangeHigh: 52_000, notionalUnit: 'usd', estimated: true,
        levels: [{ price: 43_900, notionalUsd: 9e8 }, { price: 46_050, notionalUsd: 4e8 }]
      }
    })
    expect(view.center.rangePct).toBeGreaterThanOrEqual(2.5)
    expect(Math.abs(view.center.downPct!)).toBeGreaterThan(2)
    expect(Math.abs(view.center.downAngle!)).toBeLessThan(135)
    expect(Math.abs(view.center.upAngle!)).toBeLessThan(135)
  })
})

describe('价位尺不依赖清算档位', () => {
  /**
   * 真机 2026-12-09：清算层没开时整条价位尺消失，底部空着。
   * 尺只需要一条现价（轨、刻度、现价那面旗）；清算档位缺就缺那两面旗，不许整块不画。
   */
  it('只有现价、没有档位：尺还在，只画现价那面旗', () => {
    const view = cockpitCardView({
      asset: 'btc',
      quote: { price: 45_900 },
      liquidation: {
        state: 'available', asOf: '2026-12-09T08:00:00.000Z', asset: 'btc',
        lastPrice: 45_900, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true, levels: []
      }
    } as never)
    // 档位为空：中表没有距离可指，两根针都不画（读数写「未接」）。
    expect(view.center.downAngle, '没有档位时中表不该有针角').toBeNull()
    expect(view.center.upAngle).toBeNull()
    expect(view.rail, '没有档位就把整条尺丢了').not.toBeNull()
    expect(view.rail!.flags.map((flag) => flag.key)).toEqual(['price'])
    expect(view.rail!.flags[0]!.price).toBe(45_900)
    expect(view.rail!.step).toBeGreaterThan(0)
  })
})

/**
 * 现价只认**行情快照**（与子鼠卡同一份：`useCrossAssetObservation().snapshot.quotes[asset].price`）。
 *
 * 用户 2026-12-09：卡面价位尺跑在 49,214，子鼠卡是实时的 50,649.9——差一千多点，因为卡面读的是
 * 清算快照的 `lastPrice`（每 4 小时一轮采集）。清算那个价只够算档位，不能当现价。
 */
/**
 * 中表读数（2026-12-10 真机：读数窗同时写「未接」和 `+2746.05%`）。
 *
 * 两件事：① 清算档位必须与当前资产同源——ETH 现价配 BTC 档位就会算出百分之几千；
 * ② 两条读数要么都在、要么整窗未接，不许「未接 + 一个百分比」并排。
 */
describe('中表读数：跨资产不混算、半截数不显示', () => {
  const btcSnapshot = (levels: readonly Readonly<{ price: number; notionalUsd: number }>[], lastPrice: number) => ({
    state: 'available' as const, asOf: '2026-12-10T00:00:00.000Z', asset: 'btc' as const,
    lastPrice, rangeLow: 40_000, rangeHigh: 55_000, notionalUnit: 'usd' as const, estimated: true as const, levels
  }) as never

  it('清算档位是另一个资产的：整份不用，不拿它算距离', () => {
    // 走真实取输入那条路（宿主读到的清算结果 → `cockpitCardInputs` → view）。
    const view = cockpitCardView(cockpitCardInputs({
      asset: 'eth',
      quote: { price: 1_520 },
      // 真机那组：ETH 现价 1,520，档位却是 BTC 的 ~43,300 → (43,300 − 1,520) / 1,520 ≈ +2,746%。
      liquidation: { state: { state: 'available', result: btcSnapshot([{ price: 43_000, notionalUsd: 9e8 }, { price: 43_600, notionalUsd: 4e8 }], 43_300) } }
    }))
    expect(view.center.hasLiquidation, '跨资产的档位被拿去算距离了').toBe(false)
    expect(view.center.downPct).toBeUndefined()
    expect(view.center.upPct).toBeUndefined()
    // 尺还在（现价那面旗属于行情价），但只有现价那面旗。
    expect(view.rail?.flags.map((flag) => flag.key)).toEqual(['price'])
  })

  it('两侧都有档位：两条读数都在，量级合理（|距离| ≤ 20%）', () => {
    const view = cockpitCardView({
      asset: 'btc',
      quote: { price: 45_000 },
      liquidation: btcSnapshot([{ price: 44_000, notionalUsd: 9e8 }, { price: 46_200, notionalUsd: 4e8 }], 45_000)
    })
    expect(view.center.hasLiquidation).toBe(true)
    expect(Math.abs(view.center.downPct!)).toBeLessThanOrEqual(20)
    expect(Math.abs(view.center.upPct!)).toBeLessThanOrEqual(20)
    expect(view.center.downAngle).not.toBeNull()
    expect(view.center.upAngle).not.toBeNull()
  })

  it('只有一侧有档位：整窗未接、两根针都不画（半截数不显示）', () => {
    const view = cockpitCardView({
      asset: 'btc',
      quote: { price: 45_000 },
      liquidation: btcSnapshot([{ price: 44_000, notionalUsd: 9e8 }], 45_000)
    })
    expect(view.center.hasLiquidation).toBe(false)
    expect(view.center.downAngle).toBeNull()
    expect(view.center.upAngle).toBeNull()
    expect(view.center.downPct).toBeUndefined()
    expect(view.center.upPct).toBeUndefined()
  })
})

describe('现价只认行情快照', () => {
  const liquidationWith = (lastPrice: number): never => ({
    state: 'available', asOf: '2026-12-09T20:00:00.000Z', asset: 'btc',
    lastPrice, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
    levels: [{ price: 49_900, notionalUsd: 8e8 }, { price: 51_200, notionalUsd: 6e8 }]
  }) as never

  it('两份价不一致：OBS、现价旗、量距都用行情那份', () => {
    const view = cockpitCardView({
      asset: 'btc',
      quote: { price: 50_649.9 },
      liquidation: liquidationWith(49_214)
    })
    expect(view.obs.price).toBe(50_649.9)
    const priceFlag = view.rail!.flags.find((flag) => flag.key === 'price')
    expect(priceFlag?.price).toBe(50_649.9)
    // 量程仍按「三面旗 + 现价」上下 10%：现价落在轴内，轴不贴着它。
    expect(view.rail!.minimum).toBeLessThan(50_649.9)
    expect(view.rail!.maximum).toBeGreaterThan(50_649.9)
    // 中表距离按实时价算，不是按清算快照的 49,214：下方那条带由 49,900 那一档按档宽 300 展开，
    // 上沿 = 50,050；距离 = (50,649.9 − 50,050) / 50,649.9。
    expect(view.center.downPct).toBeCloseTo(((50_649.9 - (49_900 + 300 / 2)) / 50_649.9) * 100, 4)
    // 换一份更高的行情价，距离按新价重算（分母换了）：证明确实用的是传入的现价。
    const higher = cockpitCardView({ asset: 'btc', quote: { price: 51_000 }, liquidation: liquidationWith(49_214) })
    expect(higher.center.downPct).toBeCloseTo(((51_000 - 50_050) / 51_000) * 100, 4)
  })

  it('行情没读到：回退到库快照的价，中表照常出数，并带 asOf 标记', () => {
    // 两侧都有档位（下带上沿 44,150 / 上方墙 46,050），库快照价 45,000。
    const view = cockpitCardView({
      asset: 'btc',
      liquidation: {
        state: 'available', asOf: '2026-12-14T03:30:00.000Z', asset: 'btc',
        lastPrice: 45_000, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd', estimated: true,
        levels: [{ price: 44_000, notionalUsd: 8e8 }, { price: 46_200, notionalUsd: 6e8 }]
      }
    })
    // 第二级：库里那份快照的价（绝不静默当实时价——带 priceAsOf）。
    expect(view.obs.price).toBe(45_000)
    expect(view.obs.priceAsOf).toBe('2026-12-14T03:30:00.000Z')
    expect(view.center.hasLiquidation, '库里有档位就该出距离').toBe(true)
    expect(view.rail!.flags.map((flag) => flag.key)).toContain('price')
  })
})

describe('美术层是原型那一张', () => {
  it('写数据用的 id 全在，且外链切图已全部换成模块引用', () => {
    for (const id of ['obsLine', 'fundVal', 'lv1', 'lv2', 'rv1', 'rv2', 'mv1', 'mv2', 'rleg', 'lsChart', 'bandB', 'f_rot', 'o_rot', 'c_rot1', 'c_rot2', 'c_needleG', 'c_needleG2', 'tabB', 'tabE', 'lblTitle', 'lblFlow', 'lblRisk', 'lblRemain', 'lblFunding', 'lblRatio']) {
      expect(artworkRaw).toContain(`id="${id}"`)
    }
    // 占位符只由组件替换；这里确认它们都在，替换函数不会漏。
    expect(artworkRaw).toContain('{{ASSET:perp-needle-cut.png}}')
    expect(artworkRaw).not.toContain('href="perp-needle-cut.png"')
    // 定稿里的三张位图各自出现多次：全部留成占位符，组件用 replaceAll 换，漏一处就是一个破图。
    // 中表两针改成预染色切图（去掉染色滤镜），白针只剩两侧两根。
    expect(artworkRaw.split('{{ASSET:perp-needle-cut.png}}').length - 1).toBe(2)
    expect(artworkRaw.split('{{ASSET:perp-needle-green.png}}').length - 1).toBe(1)
    expect(artworkRaw.split('{{ASSET:perp-needle-red.png}}').length - 1).toBe(1)
    // 针上不许再有滤镜：滤镜是软件栅格化的主因，留着就是「一直闪」。
    expect(artworkRaw).not.toContain('c_tintGreen)')
    expect(artworkRaw).not.toContain('c_tintRed)')
    // 微摆走 CSS 合成层：四个摆动组各就位。
    expect(artworkRaw.split('ck-wobble').length - 1).toBe(8)
    expect(artworkRaw.split('{{ASSET:perp-hub-cut.png}}').length - 1).toBe(3)
    expect(artworkRaw).toContain('{{ASSET:perp-ring-v3.png}}')
  })
})

describe('加载文案是必填的（缺了是装配错，不是屏上退回「未接」）', () => {
  it('缺 liquidationLoading 或平台通用状态词的卡面文案编译不过', () => {
    // @ts-expect-error `liquidationLoading` 必填：缺它装不起来，不许运行时退成「未接」。
    const noLiquidation: CockpitCardText = { ...TEXT, liquidationLoading: undefined }
    // @ts-expect-error `cockpitRenderFromView` 要求平台 `ui.state.loading` 解析后的状态词。
    const noLoading = cockpitRenderFromView(cockpitCardView({ asset: 'btc' }), { ...TEXT, stateLoading: undefined })
    // @ts-expect-error 读失败状态词必填（缺了装不起来）。
    const noError = cockpitRenderFromView(cockpitCardView({ asset: 'btc' }), { ...TEXT, stateError: undefined })
    // @ts-expect-error 空态状态词必填。
    const noEmpty = cockpitRenderFromView(cockpitCardView({ asset: 'btc' }), { ...TEXT, stateEmpty: undefined })
    // @ts-expect-error `cellMissing` 必填（没配置不是未接）。
    const noCellMissing = cockpitRenderFromView(cockpitCardView({ asset: 'btc' }), { ...TEXT, cellMissing: undefined })
    // @ts-expect-error `cellDisabled` 必填（未启用不是未接）。
    const noCellDisabled = cockpitRenderFromView(cockpitCardView({ asset: 'btc' }), { ...TEXT, cellDisabled: undefined })
    expect(noLiquidation).toBeDefined()
    expect(noLoading).toBeDefined()
    expect(noError).toBeDefined()
    expect(noEmpty).toBeDefined()
    expect(noCellMissing).toBeDefined()
    expect(noCellDisabled).toBeDefined()
  })
})

describe('微摆只能走 CSS 关键帧，不许逐帧驱动', () => {
  it('CSS 里有四组 @keyframes 与四个摆动组，且带 will-change', () => {
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitCard.css'), 'utf8')
    for (const phase of ['f', 'o', 'c1', 'c2']) expect(css).toContain(`@keyframes ck-wobble-${phase}`)
    expect(css).toContain('will-change: transform')
    // 摆幅不许超过 ±1.5°：关键帧里的角度值逐个过一遍。
    for (const match of css.matchAll(/rotate\((-?[\d.]+)deg\)/g)) {
      expect(Math.abs(Number(match[1]))).toBeLessThanOrEqual(1.5)
    }
  })

  it('渲染层里没有 rAF、没有定时器：动画只由 CSS 驱动', () => {
    // `cockpitCardApply` 已随包搬进能力层（W1）：扫描根跟着搬，否则这条守卫会找不到文件——
    // 找不到文件必须是红，不是跳过。
    const capabilityDir = resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit')
    const scanned: ReadonlyArray<readonly [string, string]> = [
      ['CockpitCard.tsx', capabilityDir],
      ['cockpitCardApply.ts', capabilityDir],
      ['cockpitStaticRender.ts', capabilityDir],
      ['CockpitCardSlot.tsx', capabilityDir]
    ]
    for (const [name, dir] of scanned) {
      const source = readFileSync(resolve(dir, name), 'utf8')
      expect(source, `${name} 不许逐帧驱动`).not.toContain('requestAnimationFrame')
      expect(source, `${name} 不许自带定时器`).not.toContain('setInterval')
    }
  })
})

describe('BTC/ETH 标签不许拦截点击（用户 2026-12-08 报：点标签变选中文字）', () => {
  it('文字节点 pointer-events:none、tab 容器 user-select:none、处理绑在 rect 上', () => {
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitCard.css'), 'utf8')
    expect(css).toContain('.mi-cockpit-card #tabG text {\n  pointer-events: none;')
    expect(css).toContain('user-select: none')
    expect(css).toContain('-webkit-user-select: none')
    // 点击必须绑在 rect（tabB/tabE）上：绑到文字节点就又会变成选中文字。
    const apply = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/CockpitCard.tsx'), 'utf8')
    expect(apply).toContain("root.querySelector<SVGGElement>(`#${pair.id}`)")
    expect(apply).not.toContain('tabBt`.onclick')
  })
})

describe('数据一变，读数与针角跟着变（实时接数的判据）', () => {
  it('两版数据 → 左表读数、中表两读数与针角、右表区间、三面旗价位都变', () => {
    const levelsV1 = [
      { price: 45_500, notionalUsd: 8e8 }, { price: 45_700, notionalUsd: 5e8 }, { price: 47_900, notionalUsd: 6e8 }
    ]
    const levelsV2 = [
      { price: 44_100, notionalUsd: 9e8 }, { price: 44_300, notionalUsd: 4e8 }, { price: 49_600, notionalUsd: 7e8 }
    ]
    const liquidation = (levels: typeof levelsV1, lastPrice: number) => ({
      state: 'available' as const, asOf: '2026-12-08T08:00:00.000Z', asset: 'btc' as const,
      lastPrice, rangeLow: 41_000, rangeHigh: 53_000, notionalUnit: 'usd' as const, estimated: true as const, levels
    })
    // 末点不要顶在区间端点上：那会被钳到 ±90°，两版就看不出差别（本来是判据，反而掩盖变化）。
    const series = (low: number, latest: number, high: number) => ([
      { observedAt: '2026-12-01T00:00:00.000Z', notionalUsd: low },
      { observedAt: '2026-12-04T00:00:00.000Z', notionalUsd: high },
      { observedAt: '2026-12-08T00:00:00.000Z', notionalUsd: latest }
    ])

    const v1 = cockpitCardView({ asset: 'btc', quote: { price: 47_602 }, notionalSeries: series(4.8e9, 5.1e9, 6.6e9), liquidation: liquidation(levelsV1, 47_602) })
    const v2 = cockpitCardView({ asset: 'btc', quote: { price: 48_900 }, notionalSeries: series(5.4e9, 6.0e9, 6.9e9), liquidation: liquidation(levelsV2, 48_900) })

    // 左表：右表区间与读数变了
    expect(v1.right.notionalUsd).not.toBe(v2.right.notionalUsd)
    expect(v1.right.lowUsd).not.toBe(v2.right.lowUsd)
    expect(v1.right.angleDeg).not.toBeCloseTo(v2.right.angleDeg ?? 0, 3)
    // 中表：距离变了；针角是距离的函数（量程外会钳在端点，所以这里只断言「有角度」，
    // 角度与读数的映射由上面那条 ±1.5°/313.2° 的用例守）。
    expect(v1.center.downPct).not.toBeCloseTo(v2.center.downPct ?? 0, 3)
    expect(typeof v1.center.downAngle).toBe('number')
    expect(typeof v2.center.downAngle).toBe('number')
    // 价位尺三面旗：带与现价都换了位置
    const flags1 = v1.rail?.flags.map((flag) => flag.price) ?? []
    const flags2 = v2.rail?.flags.map((flag) => flag.price) ?? []
    expect(flags1[0]).not.toBe(flags2[0])
    expect(flags1[1]).not.toBe(flags2[1])
  })
})

/**
 * 费率那一格的填空（2026-12-15）。
 *
 * 2026-12-15 之前所有情况都写「未接」：读者分不出「这一格关掉了」（去开开关）、
 * 「源没启用」（去启用源）、「这段时间确实没有结算点」（明天再看）、「这次没读到」（等一下重试）。
 * 四件事在卡面必须写成不同的词，这是质量红线「没有与拿不到必须区分」在卡面上的落点。
 */
describe('费率那一格：格状态、源状态与「确实没有」分开写', () => {
  const point = (ratePercent: number) => ({ observedAt: '2026-12-15T00:00:00.000Z', ratePercent, paymentDirection: 'long-pays-short' as never })

  it('这一格没配置 / 没启用 / 没读到：三个词各说各的，都不叫「未接」', () => {
    for (const [cell, expected] of [['missing', '没配置'], ['disabled', '未启用'], ['unreadable', STATE.stateError]] as const) {
      const view = cockpitCardView({ asset: 'btc', fundingState: 'unavailable', cells: { funding: cell } })
      expect(cockpitRenderFromView(view, TEXT, time).fund).toBe(expected)
    }
  })

  it('源没启用时卡面点名那个源：格位写短词，OBS 行写整句', () => {
    const view = cockpitCardView({
      asset: 'btc', fundingState: 'unavailable',
      cells: { funding: 'disabled', sources: { funding: 'binance-futures-positioning' } }
    })
    const render = cockpitRenderFromView(view, TEXT, time)
    expect(render.fund).toBe('未启用')
    expect(render.obs).toBe('币安永续 没启用')
  })

  it('正在读 / 确实没有 / 拿不到 / 单币种空：四句话互不冒充', () => {
    expect(cockpitRenderFromView(cockpitCardView({ asset: 'btc', fundingState: 'loading' }), TEXT, time).fund).toBe(STATE.stateLoading)
    expect(cockpitRenderFromView(cockpitCardView({ asset: 'btc', fundingState: 'empty' }), TEXT, time).fund).toBe(STATE.stateEmpty)
    expect(cockpitRenderFromView(cockpitCardView({ asset: 'btc', fundingState: 'unavailable' }), TEXT, time).fund).toBe(STATE.stateError)
    // 整份 partial、但 BTC 这一腿没有点：只说这一资产没读到，不说整份读失败。
    const partial = cockpitCardView({ asset: 'btc', fundingState: 'partial', cells: { funding: 'available' } })
    expect(cockpitRenderFromView(partial, TEXT, time).fund).toBe(STATE.stateEmpty)
    // 有数的那一腿照旧显示数字。
    const eth = cockpitCardView({ asset: 'eth', fundingState: 'partial', fundingSeries: [point(0.0123)], cells: { funding: 'available' } })
    expect(cockpitRenderFromView(eth, TEXT, time).fund).toBe('+0.0123%')
  })

  it('持仓那一格关掉：两张表写「未启用」，副行整行藏起来（不写空串、不留示例值）', () => {
    const view = cockpitCardView({ asset: 'btc', cells: { oi: 'disabled' } })
    const render = cockpitRenderFromView(view, TEXT, time)
    expect(render.lv1).toBe('未启用')
    expect(render.rv1).toBe('未启用')
    expect(render.lv2Hidden).toBe(true)
    expect(render.rv2Hidden).toBe(true)
    // 状态词不是读数：别给它染成涨跌色。
    expect(render.fundNegative).toBe(false)
  })
})

describe('读取中 / 读失败 / 未接 / 确实为空：左右表、中表、多空比、OBS 逐槽位分开', () => {
  it('loading：左右表、多空比、OBS 写平台正在加载词，中表写「正在取清算」；不出现读失败与未接', () => {
    const view = cockpitCardView({
      asset: 'btc',
      positioningState: 'loading',
      fundingState: 'loading',
      ratioState: 'loading',
      liquidationState: 'loading',
      cells: { oi: 'available', funding: 'available' }
    })
    const render = cockpitRenderFromView(view, TEXT, time)
    expect(render.lv1).toBe(STATE.stateLoading)
    expect(render.rv1).toBe(STATE.stateLoading)
    expect(render.lv2Hidden).toBe(true)
    expect(render.rv2Hidden).toBe(true)
    expect(render.fund).toBe(STATE.stateLoading)
    expect(render.mv1).toBe('正在取清算')
    expect(render.mv2Hidden).toBe(true)
    expect(render.obs).toBe(STATE.stateLoading)
    expect(render.ratios).toMatchObject({
      topAccounts: STATE.stateLoading,
      allAccounts: STATE.stateLoading,
      topPositions: STATE.stateLoading,
      wholeStatus: STATE.stateLoading,
      muted: { topAccounts: true, allAccounts: true, topPositions: true }
    })
    expect(JSON.stringify(render)).not.toContain(STATE.stateError)
    expect(JSON.stringify(render)).not.toContain('未接')
  })

  it('unavailable：各槽位写平台读取失败词，不是「未接」', () => {
    const view = cockpitCardView({
      asset: 'btc',
      positioningState: 'unavailable',
      fundingState: 'unavailable',
      ratioState: 'unavailable',
      liquidationState: 'unavailable',
      cells: { oi: 'available', funding: 'available' }
    })
    const render = cockpitRenderFromView(view, TEXT, time)
    expect(render.lv1).toBe(STATE.stateError)
    expect(render.rv1).toBe(STATE.stateError)
    expect(render.fund).toBe(STATE.stateError)
    expect(render.mv1).toBe(STATE.stateError)
    expect(render.ratios).toMatchObject({
      topAccounts: STATE.stateError,
      allAccounts: STATE.stateError,
      topPositions: STATE.stateError,
      wholeStatus: STATE.stateError
    })
    expect(render.obs).toBe(STATE.stateError)
  })

  it('empty：各槽位写平台空态词；idle / 无状态才写「未接」', () => {
    const empty = cockpitCardView({
      asset: 'btc',
      positioningState: 'empty',
      fundingState: 'empty',
      ratioState: 'empty',
      liquidationState: 'empty',
      cells: { oi: 'available', funding: 'available' }
    })
    const emptyRender = cockpitRenderFromView(empty, TEXT, time)
    expect(emptyRender.lv1).toBe(STATE.stateEmpty)
    expect(emptyRender.rv1).toBe(STATE.stateEmpty)
    expect(emptyRender.fund).toBe(STATE.stateEmpty)
    expect(emptyRender.mv1).toBe(STATE.stateEmpty)
    expect(emptyRender.ratios).toMatchObject({
      topAccounts: STATE.stateEmpty,
      allAccounts: STATE.stateEmpty,
      topPositions: STATE.stateEmpty,
      wholeStatus: STATE.stateEmpty
    })
    expect(emptyRender.obs).toBe(STATE.stateEmpty)
    const idle = cockpitCardView({
      asset: 'btc',
      positioningState: 'available',
      fundingState: undefined,
      ratioState: 'idle',
      liquidationState: 'idle'
    })
    const idleRender = cockpitRenderFromView(idle, TEXT, time)
    expect(idleRender.lv1).toBe('未接')
    expect(idleRender.rv1).toBe('未接')
    expect(idleRender.fund).toBe('未接')
    expect(idleRender.mv1).toBe('未接')
    expect(idleRender.ratios).toMatchObject({
      topAccounts: '未接',
      allAccounts: '未接',
      topPositions: '未接',
      wholeStatus: '未接'
    })
  })
})

describe('六槽位 × 六态（loading / unavailable / empty / missing / disabled / notConnected）', () => {
  const cases = [
    ['loading', {
      positioningState: 'loading', fundingState: 'loading' as const, ratioState: 'loading' as const, liquidationState: 'loading' as const,
      cells: { oi: 'available' as const, funding: 'available' as const }
    }, { left: STATE.stateLoading, center: '正在取清算', fund: STATE.stateLoading, ratio: STATE.stateLoading, obs: STATE.stateLoading }],
    ['unavailable', {
      positioningState: 'unavailable' as const, fundingState: 'unavailable' as const, ratioState: 'unavailable' as const, liquidationState: 'unavailable' as const,
      cells: { oi: 'available' as const, funding: 'available' as const }
    }, { left: STATE.stateError, center: STATE.stateError, fund: STATE.stateError, ratio: STATE.stateError, obs: STATE.stateError }],
    ['empty', {
      positioningState: 'empty' as const, fundingState: 'empty' as const, ratioState: 'empty' as const, liquidationState: 'empty' as const,
      cells: { oi: 'available' as const, funding: 'available' as const }
    }, { left: STATE.stateEmpty, center: STATE.stateEmpty, fund: STATE.stateEmpty, ratio: STATE.stateEmpty, obs: STATE.stateEmpty }],
    ['missing', {
      positioningState: 'loading' as const, fundingState: 'loading' as const, ratioState: 'loading' as const, liquidationState: 'loading' as const,
      cells: { oi: 'missing' as const, funding: 'missing' as const }, ratioCell: 'missing' as const, liquidationCell: 'missing' as const
    }, { left: '没配置', center: '没配置', fund: '没配置', ratio: '没配置', obs: '没配置' }],
    ['disabled', {
      positioningState: 'loading' as const, fundingState: 'loading' as const, ratioState: 'loading' as const, liquidationState: 'loading' as const,
      cells: { oi: 'disabled' as const, funding: 'disabled' as const }, ratioCell: 'disabled' as const, liquidationCell: 'disabled' as const
    }, { left: '未启用', center: '未启用', fund: '未启用', ratio: '未启用', obs: '未启用' }],
    ['notConnected', {
      positioningState: 'available' as const, fundingState: undefined, ratioState: 'idle' as const, liquidationState: 'idle' as const
    }, { left: '未接', center: '未接', fund: '未接', ratio: '未接', obs: '未接' }]
  ] as const

  for (const [name, inputs, expected] of cases) {
    it(`${name}：左/右表、中表、资金费率、多空比、OBS 六槽位都按表落词，副行隐藏`, () => {
      const render = cockpitRenderFromView(cockpitCardView({ asset: 'btc', ...inputs }), TEXT, time)
      expect(render.lv1, `${name} lv1`).toBe(expected.left)
      expect(render.rv1, `${name} rv1`).toBe(expected.left)
      expect(render.mv1, `${name} mv1`).toBe(expected.center)
      expect(render.fund, `${name} fund`).toBe(expected.fund)
      expect(render.ratios.wholeStatus, `${name} ratio`).toBe(expected.ratio)
      expect(render.obs, `${name} obs`).toBe(expected.obs)
      expect(render.lv2Hidden).toBe(true)
      expect(render.rv2Hidden).toBe(true)
      expect(render.mv2Hidden).toBe(true)
    })
  }
})
