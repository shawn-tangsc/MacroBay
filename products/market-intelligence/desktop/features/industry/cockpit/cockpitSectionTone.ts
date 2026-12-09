import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

import type { CockpitDrawerText } from './cockpitText'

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

/**
 * 关键段（用户 2026-12-10）：只有这两段读失败，页头才允许是红的。
 * 三只表＝持仓 + 中表清算；持仓名义额与费率＝持仓 + 费率。
 */
export const COCKPIT_CRITICAL_SECTION_IDS: readonly CockpitDrawerSectionId[] = Object.freeze(['dials', 'series'])

/**
 * 页头那颗（2026-12-10 分级）：**一段次要数据缺不该等于整个抽屉坏**。
 * - 关键段任一段 `bad` → `bad`；
 * - 其它段任何缺口（warn/bad/muted）→ 最多 `warn`，并把缺口的段名列出来；
 * - 九段全 `muted` → `muted`；其余 → `ok`。
 */
export function cockpitDrawerLight(
  sections: Readonly<Record<CockpitDrawerSectionId, CockpitDrawerSectionDetail>>
): Readonly<{ tone: CardStatusLightTone; gaps: readonly CockpitDrawerSectionId[] }> {
  const criticalBad = COCKPIT_CRITICAL_SECTION_IDS.some((id) => sections[id].tone === 'bad')
  const allMuted = COCKPIT_DRAWER_SECTION_IDS.every((id) => sections[id].tone === 'muted')
  const gaps = COCKPIT_DRAWER_SECTION_IDS.filter((id) => sections[id].tone !== 'ok')
  if (criticalBad) return Object.freeze({ tone: 'bad', gaps })
  if (allMuted) return Object.freeze({ tone: 'muted', gaps })
  if (gaps.length > 0) return Object.freeze({ tone: 'warn', gaps })
  return Object.freeze({ tone: 'ok', gaps })
}

/** 页头那颗：整个抽屉的综合情况（最差优先；九段全 muted 才是 muted）。 */
export function cockpitWorstTone(tones: readonly CardStatusLightTone[]): CardStatusLightTone {
  if (tones.length === 0) return 'muted'
  if (tones.some((tone) => tone === 'bad')) return 'bad'
  if (tones.some((tone) => tone === 'warn')) return 'warn'
  if (tones.every((tone) => tone === 'muted')) return 'muted'
  return 'ok'
}

/** 一段的明细：灯档、原始 state（文案按它分句）、读失败时的原因码。 */
export type CockpitDrawerSectionDetail = Readonly<{
  tone: CardStatusLightTone
  /** 原始 state：`available` / `empty` / `unavailable` / `idle` / `hidden` / `loading` / 没有这份源。 */
  state?: string
  failureCode?: string
}>

/** 九段各自的明细（灯与文案都从这里取，渲染层不再各判一套）。 */
export function cockpitDrawerSections(input: CockpitDrawerToneInput): Readonly<Record<CockpitDrawerSectionId, CockpitDrawerSectionDetail>> {
  const of = (state: AnyState | undefined): CockpitDrawerSectionDetail => Object.freeze({
    tone: cockpitToneOf(state?.state, state?.stale),
    ...(state === undefined ? {} : { state: state.state }),
    ...(state !== undefined && 'failureCode' in state && typeof (state as { failureCode?: unknown }).failureCode === 'string'
      ? { failureCode: (state as { failureCode: string }).failureCode }
      : {})
  })
  const merge = (parts: readonly CockpitDrawerSectionDetail[]): CockpitDrawerSectionDetail => {
    const failed = parts.find((part) => part.state === 'unavailable')
    return Object.freeze({
      tone: cockpitCombineTones(parts.map((part) => part.tone)),
      ...(failed?.state === undefined ? {} : { state: failed.state }),
      ...(failed?.failureCode === undefined ? {} : { failureCode: failed.failureCode })
    })
  }
  // 清算层关着时它**不参与**足迹那段的判据：没开不是故障，加进来会把整段误判成「有一部分没到」。
  const liquidationLayer = input.liquidation?.enabled === true ? input.liquidation.state : undefined
  const footprintParts = liquidationLayer === undefined
    ? [of(input.footprint?.state)]
    : [of(input.footprint?.state), of(liquidationLayer)]
  return Object.freeze({
    dials: merge([of(input.positioning), of(input.liquidationRead?.state)]),
    map: of(input.liquidationRead?.state),
    heatmap: of(input.extras?.liquidationHeatmap),
    liquidations: of(input.extras?.liquidationBars),
    orders: of(input.extras?.liquidationOrders),
    series: merge([of(input.positioning), of(input.funding)]),
    ratios: of(input.ratio?.state),
    footprint: merge(footprintParts),
    whales: merge([of(input.extras?.whale?.bands), of(input.extras?.whale?.top)])
  })
}

/** 九段各自的灯（页头与段头共用这一份计算）。 */
export function cockpitDrawerTones(input: CockpitDrawerToneInput): Readonly<Record<CockpitDrawerSectionId, CardStatusLightTone>> {
  const of = (state: AnyState | undefined): CardStatusLightTone => cockpitToneOf(state?.state, state?.stale)
  // 与 `cockpitDrawerSections` 同一条口径：清算层关着时不参与足迹段的判据。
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
    footprint: liquidationLayer === undefined
      ? of(input.footprint?.state)
      : cockpitCombineTones([of(input.footprint?.state), of(liquidationLayer)]),
    whales: cockpitCombineTones([of(input.extras?.whale?.bands), of(input.extras?.whale?.top)])
  })
}

/** 一段在页头缺口句里叫什么（用段头自己的标题，不另起一套名字）。 */
export function cockpitSectionName(text: CockpitDrawerText, id: CockpitDrawerSectionId): string {
  switch (id) {
    case 'dials': return text.anchorDials
    case 'map': return text.anchorMap
    case 'heatmap': return text.anchorHeatmap
    case 'liquidations': return text.anchorLiquidationBars
    case 'orders': return text.anchorOrders
    case 'series': return text.sectionSeries
    case 'ratios': return text.anchorRatios
    case 'footprint': return text.anchorFootprint
    default: return text.anchorWhale
  }
}

/**
 * 一段标题后面那颗灯的句子：按**原因**分，不再一律说「这张卡的数据源都连不上」——
 * 一段读不到不等于整卡，而且读者需要知道是读失败、没启用、还是这段时间确实没有。
 */
export function cockpitSectionLightText(text: CockpitDrawerText, detail: CockpitDrawerSectionDetail): string {
  if (detail.tone === 'bad') {
    return text.sectionLightBad.replace('{code}', detail.failureCode ?? '—')
  }
  if (detail.tone === 'warn') return text.sectionLightWarn
  if (detail.tone === 'ok') return text.sectionLightOk
  // muted：按 state 分清「确实没有」「没启用」「还没读到」「没有这份源」。
  switch (detail.state) {
    case 'empty': return text.sectionLightEmpty
    case 'idle':
    case 'hidden': return text.sectionLightDisabled
    case 'loading': return text.sectionLightLoading
    default: return text.sectionLightAbsent
  }
}

/** 页头那颗灯的句子：分级结果 → 一句话（缺口时列出段名）。 */
export function cockpitDrawerLightText(
  text: CockpitDrawerText,
  light: Readonly<{ tone: CardStatusLightTone; gaps: readonly CockpitDrawerSectionId[] }>
): string {
  if (light.tone === 'bad') return text.drawerLightBad
  if (light.tone === 'muted') return text.drawerLightAllMuted
  if (light.tone === 'warn') {
    return text.drawerLightGaps
      .replace('{count}', String(light.gaps.length))
      .replace('{names}', light.gaps.map((id) => cockpitSectionName(text, id)).join(text.sectionNameSeparator))
  }
  return text.drawerLightOk
}
