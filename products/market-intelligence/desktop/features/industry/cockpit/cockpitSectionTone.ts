import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

/**
 * 抽屉里每段标题后面那颗状态灯（用户 2026-12-10：「每个标题都要一个警示灯，描述这个标题的数据获取的联通情况」）。
 *
 * 判据只在**数据 state** 上算，不在渲染层猜：
 * - `available` → `ok`；同一份但带 `stale` → `warn`（旧数据，能看但别当新的）
 * - `partial`（只到了一部分腿，例如费率只读到 BTC）→ `warn`
 * - `unavailable` → `bad`（读失败）
 * - `empty` / `idle` / `hidden` / `loading` / 没有这份源 → `muted`（没有、未启用、还没读到）
 *
 * 一段由几份数据拼起来的（三只表＝持仓+费率+清算；巨鲸＝档位+Top；段内选了清算层还要它）：
 * 任一份 `bad` → 整段 `bad`；否则任一份 `warn` → `warn`；全部 `muted` → `muted`；
 * `ok` 与 `muted` 混着 → `warn`（有一部分确实没到）。
 *
 * 页头那颗灯表示**整个抽屉**：任一段 `bad` → `bad`；否则任一段 `warn` → `warn`；
 * 九段全部 `muted` → `muted`；否则 `ok`（用户 2026-12-10 的原话）。
 *
 * 颜色只是第二信号：每颗灯都带 `aria-label` 状态词与 Tooltip（共享件 `CardStatusLight` 给）。
 */
export const COCKPIT_DRAWER_SECTION_IDS = [
  /*
   * 顺序＝故事线（2026-12-09）：先危险 → 再有没有被强平 → 再钱流 → 再谁在做 → 再成本与巨鲸。
   * 2026-12-10：「强平判定」不再独立成段（那一行进了页头），段落数 10 → 9。
   */
  'dials', 'map', 'heatmap', 'liquidations',
  'orders', 'series', 'ratios', 'footprint', 'whales'
] as const

export type CockpitDrawerSectionId = (typeof COCKPIT_DRAWER_SECTION_IDS)[number]

type AnyState = Readonly<{ state: string; stale?: boolean }>

export type CockpitDrawerToneInput = Readonly<{
  positioning?: AnyState
  funding?: AnyState
  ratio?: Readonly<{ state: AnyState }>
  footprint?: Readonly<{ state: AnyState }>
  /** 页面「清算层」开关：关着时它不参与足迹那段的判据（没开不是故障）。 */
  liquidation?: Readonly<{ state: AnyState; enabled?: boolean }>
  /** 三只表/清算地图读的那份（常开、库优先）。 */
  liquidationRead?: Readonly<{ state: AnyState }>
  extras?: Readonly<{
    liquidationBars?: AnyState
    liquidationOrders?: AnyState
    liquidationHeatmap?: AnyState
    whale?: Readonly<{ bands?: AnyState; top?: AnyState }>
  }>
}>

/** 单份 state → 灯。 */
export function cockpitToneOf(state: string | undefined, stale = false): CardStatusLightTone {
  if (state === undefined) return 'muted'
  if (state === 'available') return stale ? 'warn' : 'ok'
  if (state === 'partial') return 'warn'
  if (state === 'unavailable' || state === 'error') return 'bad'
  // empty（确实没有）/ idle（没启用）/ hidden（这一行被关掉）/ loading：都不是故障，但也不能说「联通正常」。
  return 'muted'
}

/** 一段由几份数据拼起来时的合并：坏消息优先，缺一部分算降级。 */
export function cockpitCombineTones(tones: readonly CardStatusLightTone[]): CardStatusLightTone {
  if (tones.length === 0) return 'muted'
  if (tones.some((tone) => tone === 'bad')) return 'bad'
  if (tones.some((tone) => tone === 'warn')) return 'warn'
  if (tones.every((tone) => tone === 'muted')) return 'muted'
  // ok 与 muted 混着：有一部分数据没到。
  return tones.some((tone) => tone === 'muted') ? 'warn' : 'ok'
}

/** 页头那颗：整个抽屉的综合情况（最差优先；九段全 muted 才是 muted）。 */
export function cockpitWorstTone(tones: readonly CardStatusLightTone[]): CardStatusLightTone {
  if (tones.length === 0) return 'muted'
  if (tones.some((tone) => tone === 'bad')) return 'bad'
  if (tones.some((tone) => tone === 'warn')) return 'warn'
  if (tones.every((tone) => tone === 'muted')) return 'muted'
  return 'ok'
}

/** 九段各自的灯，一次算好：页头那颗取这里的最差，不另算一套。 */
export function cockpitDrawerTones(input: CockpitDrawerToneInput): Readonly<Record<CockpitDrawerSectionId, CardStatusLightTone>> {
  const of = (state: AnyState | undefined): CardStatusLightTone => cockpitToneOf(state?.state, state?.stale)
  const liquidationLayer = input.liquidation?.enabled === true ? input.liquidation.state : undefined
  return Object.freeze({
    // 三只表放大：左表读持仓、中表读清算、右表读持仓；费率那档不在这一段里。
    dials: cockpitCombineTones([of(input.positioning), of(input.liquidationRead?.state)]),
    map: of(input.liquidationRead?.state),
    heatmap: of(input.extras?.liquidationHeatmap),
    liquidations: of(input.extras?.liquidationBars),
    orders: of(input.extras?.liquidationOrders),
    series: cockpitCombineTones([of(input.positioning), of(input.funding)]),
    ratios: of(input.ratio?.state),
    footprint: cockpitCombineTones([of(input.footprint?.state), of(liquidationLayer)]),
    whales: cockpitCombineTones([of(input.extras?.whale?.bands), of(input.extras?.whale?.top)])
  })
}
