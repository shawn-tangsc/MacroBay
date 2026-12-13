import type { MacroSeriesReadingsResultDto } from '../../../../contracts/macro/macroSeriesReadingsContracts'

/**
 * 资金面卡「外部资金条件」（用户 2026-12-13 选定方案 C）的**取数规则**：把五条日频序列的
 * 读口结果折成「几行数字 + 两组图」。
 *
 * 这一层只做算术与状态判定，不拼句子、不写单位：
 * 1. **窗口 90 个自然日**：以最新一条读数为终点往回 89 天（周末与假期没有行是源的事实，不补；
 *    块头那句「近 90 天」说的是自然日跨度，不是「90 条读数」）。
 * 2. **HY/IG 同图画「较窗口起点的 bp 差」**：两条量级差近 4 倍，同轴画百分比会把 IG 压平；
 *    差值形状不变。逆回购单独一图，单位百万美元。
 * 3. **「较上次」只在有两条读数时给**：只有一天数据时整列撤掉（不写 0、不写「—」）。
 * 4. **三种「没有」分开**：未接入（序列没登记 / 调用方没请求）、没读到（读库失败）、
 *    没有读数（序列在但没行）。谁也不写成 0。
 * 5. **TGA 原值是原始美元**（财政部每日报表原样）：这一层不折单位，折成十亿美元是渲染层的事。
 */
export type LeadUnit = 'percent' | 'billionUsd' | 'rawUsd' | 'jpy'

export type LeadReadingId = 'credit-spread-hy' | 'credit-spread-ig' | 'reverse-repo' | 'usd-jpy' | 'tga'

export type LeadRowState = 'value' | 'not-integrated' | 'unavailable' | 'no-readings'

export type LeadChange = Readonly<{
  direction: 'widen' | 'narrow' | 'up' | 'down' | 'flat'
  magnitude: number
  unit: 'bp' | 'millionUsd' | 'billionUsd' | 'jpy'
}>

export type LeadPoint = Readonly<{ date: string; value: number }>

export type LeadValueRow =
  | Readonly<{
    id: LeadReadingId
    state: 'value'
    /** 原值：利差是 percent（3.76 = 3.76%）、逆回购是十亿美元、TGA 是原始美元、日元是每美元多少日元。 */
    value: number
    unit: LeadUnit
    /** 数据日（UTC 日粒度）。 */
    observedAt: string
    /** 与上一条读数的差；只有一条时缺席。 */
    change?: LeadChange
    /** 90 天窗口（升序）；只有一天时长度 1。 */
    window: readonly LeadPoint[]
  }>
  | Readonly<{ id: LeadReadingId; state: 'not-integrated' | 'unavailable' | 'no-readings' }>

export type LeadChartSeries = Readonly<{
  id: LeadReadingId
  /** 折线上的点（HY/IG 是「较窗口起点的 bp 差」，逆回购是百万美元）。 */
  points: readonly Readonly<{ date: string; value: number }>[]
}>

export type LeadChart = Readonly<{
  kind: 'basis-point-diff' | 'million-usd'
  series: readonly LeadChartSeries[]
}>

export type CapitalLeadGroups = Readonly<{
  /** 左组：钱贵不贵 · 信用利差。 */
  credit: Readonly<{ rows: readonly LeadValueRow[]; chart?: LeadChart }>
  /** 右组：钱松不松 · 美元供给。 */
  usd: Readonly<{ rows: readonly LeadValueRow[]; chart?: LeadChart }>
}>

export type LeadInput = Readonly<{
  'credit-spread-hy'?: MacroSeriesReadingsResultDto
  'credit-spread-ig'?: MacroSeriesReadingsResultDto
  'reverse-repo'?: MacroSeriesReadingsResultDto
  'usd-jpy'?: MacroSeriesReadingsResultDto
  'tga'?: MacroSeriesReadingsResultDto
}>

export const leadWindowDays = 90

/** 读口结果 → 一行读数。缺席（调用方没请求）= 未接入；`no-readings` 与「没读到」分开。 */
function rowOf(id: LeadReadingId, result: MacroSeriesReadingsResultDto | undefined, unit: LeadUnit): LeadValueRow {
  if (result === undefined) return Object.freeze({ id, state: 'not-integrated' as const })
  if (result.state === 'unavailable') {
    if (result.reasonCode === 'no-readings') return Object.freeze({ id, state: 'no-readings' as const })
    if (result.reasonCode === 'unknown-series') return Object.freeze({ id, state: 'not-integrated' as const })
    return Object.freeze({ id, state: 'unavailable' as const })
  }
  // 升序窗口（读口给的是新的在前），只保留合法的日频读数。
  const ascending = [...result.readings]
    .filter((reading) => /^\d{4}-\d{2}-\d{2}$/.test(reading.date) && Number.isFinite(reading.value))
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0))
  const latest = ascending[ascending.length - 1]
  if (latest === undefined) return Object.freeze({ id, state: 'no-readings' as const })
  // 自然日窗口：终点是最新读数那天，往前 89 天（含当天共 90 天）。
  const windowStart = new Date(Date.parse(`${latest.date}T00:00:00.000Z`) - (leadWindowDays - 1) * 86_400_000).toISOString().slice(0, 10)
  const inWindow = ascending.filter((reading) => reading.date >= windowStart)
  const previous = inWindow[inWindow.length - 2]
  const difference = previous === undefined ? undefined : latest.value - previous.value
  return Object.freeze({
    id,
    state: 'value' as const,
    value: latest.value,
    unit,
    observedAt: latest.date,
    ...(difference === undefined ? {} : { change: changeOf(id, difference) }),
    window: Object.freeze(inWindow.map((reading) => Object.freeze({ date: reading.date, value: reading.value })))
  })
}

function changeOf(id: LeadReadingId, difference: number): LeadChange {
  const epsilon = Math.abs(difference) < 1e-9
  const magnitude = Math.abs(difference)
  if (id === 'credit-spread-hy' || id === 'credit-spread-ig') {
    // 利差走阔 = 数字变大（percent → bp）。
    return Object.freeze({ direction: epsilon ? 'flat' : difference > 0 ? 'widen' : 'narrow', magnitude: round(magnitude * 100), unit: 'bp' })
  }
  if (id === 'usd-jpy') {
    return Object.freeze({ direction: epsilon ? 'flat' : difference > 0 ? 'up' : 'down', magnitude: round(magnitude), unit: 'jpy' })
  }
  if (id === 'tga') {
    // TGA 是财政部一般账户余额（原始美元）：屏上一律十亿美元，差值同单位。
    return Object.freeze({ direction: epsilon ? 'flat' : difference > 0 ? 'up' : 'down', magnitude: round(magnitude / 1e9), unit: 'billionUsd' })
  }
  // 逆回购是余额：减少 = 钱被抽走。方向词用「增加/减少」，不套利差那套。
  return Object.freeze({ direction: epsilon ? 'flat' : difference > 0 ? 'up' : 'down', magnitude: round(magnitude * 1000), unit: 'millionUsd' })
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/** 只有一条读数时不画线：点不成线，画一个点会让人以为「今天就是全部」。 */
function chartOf(kind: LeadChart['kind'], rows: readonly LeadValueRow[], ids: readonly LeadReadingId[]): LeadChart | undefined {
  const series: LeadChartSeries[] = []
  for (const id of ids) {
    const row = rows.find((candidate) => candidate.id === id)
    if (row === undefined || row.state !== 'value' || row.window.length < 2) continue
    const start = row.window[0]!.value
    const points = kind === 'basis-point-diff'
      ? row.window.map((point) => Object.freeze({ date: point.date, value: round((point.value - start) * 100) }))
      : row.window.map((point) => Object.freeze({ date: point.date, value: round(point.value * 1000) }))
    series.push(Object.freeze({ id, points: Object.freeze(points) }))
  }
  return series.length === 0 ? undefined : Object.freeze({ kind, series: Object.freeze(series) })
}

/**
 * 五组序列 → 两组（信用利差 / 美元供给）。
 * `tga` 2026-12-13 起接 DTS 日频（用户定 B 案）：有数就画成一行，只给数字不进图。
 */
export function capitalLeadGroupsOf(input: LeadInput): CapitalLeadGroups {
  const creditRows = Object.freeze([
    rowOf('credit-spread-hy', input['credit-spread-hy'], 'percent'),
    rowOf('credit-spread-ig', input['credit-spread-ig'], 'percent')
  ])
  const usdRows = Object.freeze([
    rowOf('reverse-repo', input['reverse-repo'], 'billionUsd'),
    rowOf('tga', input.tga, 'rawUsd'),
    rowOf('usd-jpy', input['usd-jpy'], 'jpy')
  ])
  const creditChart = chartOf('basis-point-diff', creditRows, ['credit-spread-hy', 'credit-spread-ig'])
  const usdChart = chartOf('million-usd', usdRows, ['reverse-repo'])
  return Object.freeze({
    credit: Object.freeze({ rows: creditRows, ...(creditChart === undefined ? {} : { chart: creditChart }) }),
    usd: Object.freeze({ rows: usdRows, ...(usdChart === undefined ? {} : { chart: usdChart }) })
  })
}
