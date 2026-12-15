import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Popover, helpTrigger } from '@platform/ui/components/popover'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { CapitalLeadChart } from './CapitalLeadChart'
import { CapitalLeadSparkline } from './CapitalLeadSparkline'
import type { CapitalLeadGroups, LeadChange, LeadValueRow } from './capitalLeadReadings'

const BASE = 'pages.intelligence.portal.dashboard.capitalConditions.lead'

/**
 * 卡底通栏「外部资金条件」（用户 2026-12-13 选定方案 C，按原型落码）。
 *
 * 三件事按原型定死：
 * 1. 块头：标题 + ⓘ，右侧那一句窗口说明**只写一次**（日频 · 近 90 天 · 各条以行内截止日为准）；
 *    不写「约滞后 1 个交易日」——HY/IG 落后 3 天、逆回购 2 天、日元 9 天，一个数盖不住最旧那条。
 * 2. 两组并排：钱贵不贵（信用利差 HY/IG 同图）｜钱松不松（逆回购一图）；
 *    每行行尾再补一格 96×22 的行内迷你走势（用户 2026-12-13 选方案 A），五行都有，
 *    末点＝该行「截至」；各行走势独立缩放，只比形状、不跨行比高低。
 * 3. 分析句在整块最底部通栏一行，**只有分析输出里有那句时才画**；没有就整行不出现（不占位、不写「暂无」）。
 *
 * 「没有」分三档写：未接入 / 没读到 / 没有读数——谁也不写成 0。
 */
export function CapitalLeadConditionsBlock(props: Readonly<{
  groups: CapitalLeadGroups | undefined
  /** 分析输出的那句「钱紧 / 钱松」：字段有就画，没有整行不出现。 */
  story?: string
}>): React.ReactElement {
  const resolveText = useProductTextKey()
  const key = (name: string): string => `${BASE}.${name}`
  const groups = props.groups
  const story = props.story?.trim() ?? ''
  return <section className="mi-capital-conditions__lead" aria-label={resolveText(key('title'))}>
    <div className="mi-capital-conditions__lead-head">
      <div className="mi-capital-conditions__flow-title">
        <h3>{resolveText(key('title'))}</h3>
        <Popover
          lines={[{ labelKey: key('scopeNote') }]}
          resolveText={resolveText}
          trigger={(triggerProps) => <IconButton {...triggerProps} ariaLabelKey={key('infoAria')}
            icon={Info} size="sm" resolveText={resolveText} variant="plain" />} />
      </div>
      <span className="mi-capital-conditions__lead-window">{resolveText(key('window'))}</span>
      {helpTrigger({ text: resolveText(key('windowHelp')) })}
    </div>
    <div className="mi-capital-conditions__lead-groups">
      <LeadGroup title={resolveText(key('creditGroup'))} rows={groups?.credit.rows ?? []}
        chart={groups?.credit.chart} formatTick={(value) => `${value > 0 ? '+' : ''}${String(value)}`}
        formatValue={(value) => `${value > 0 ? '+' : ''}${String(value)}bp`}
        labelOf={(id) => resolveText(key(`row.${rowKeyOf(id)}`))} chartSummary={resolveText(key('chartAria'))} resolveText={resolveText} />
      <LeadGroup title={resolveText(key('usdGroup'))} rows={groups?.usd.rows ?? []}
        chart={groups?.usd.chart} formatTick={(value) => `$${String(value)}M`}
        formatValue={(value) => `$${String(value)}M`}
        labelOf={(id) => resolveText(key(`row.${rowKeyOf(id)}`))} chartSummary={resolveText(key('chartAria'))} resolveText={resolveText} />
    </div>
    {story === '' ? null : <p className="mi-capital-conditions__lead-story">
      <span className="mi-capital-conditions__lead-story-label">{resolveText(key('storyLabel'))}</span>
      {story}
    </p>}
  </section>
}

function LeadGroup(props: Readonly<{
  title: string
  rows: readonly LeadValueRow[]
  chart?: CapitalLeadGroups['credit']['chart']
  formatTick: (value: number) => string
  formatValue: (value: number) => string
  labelOf: (id: string) => string
  /** 读屏摘要模板（带 `{from}` `{to}` `{series}`），由文案表给。 */
  chartSummary: string
  resolveText: (key: string) => string
}>): React.ReactElement {
  const resolveText = props.resolveText
  return <div className="mi-capital-conditions__lead-group">
    <p className="mi-capital-conditions__lead-group-title">{props.title}</p>
    {props.chart === undefined
      ? null
      : <CapitalLeadChart chart={props.chart} labelOf={props.labelOf} formatTick={props.formatTick} formatValue={props.formatValue}
        summary={props.chartSummary} />}
    {props.rows.map((row) => <LeadRow key={row.id} row={row} resolveText={resolveText} />)}
  </div>
}

function LeadRow(props: Readonly<{ row: LeadValueRow; resolveText: (key: string) => string }>): React.ReactElement {
  const key = (name: string): string => `${BASE}.${name}`
  const resolveText = props.resolveText
  const row = props.row
  const label = resolveText(key(`row.${rowKeyOf(row.id)}`))
  if (row.state !== 'value') {
    return <p className="mi-capital-conditions__lead-row" data-state={row.state}>
      <span className="mi-capital-conditions__lead-row-label">{label}</span>
      <span className="mi-capital-conditions__lead-row-value" data-state={row.state}>
        {resolveText(key(`state.${row.state}`))}
      </span>
    </p>
  }
  // 只有 ≥2 个点的行才画线；单点那一格留空（不画点、不画空框），避免右缘跳动。
  const empty = row.window.length < 2
  return <p className="mi-capital-conditions__lead-row" data-trend-row="true">
    <span className="mi-capital-conditions__lead-row-label">{label}</span>
    <span className="mi-capital-conditions__lead-row-value">{valueTextOf(row)}</span>
    {row.change === undefined ? null : <span className="mi-capital-conditions__lead-row-change">
      {resolveText(key(`change.${changeWordOf(row.id, row.change)}`)).replace('{amount}', changeAmountTextOf(row.id, row.change))}
    </span>}
    <span className="mi-capital-conditions__lead-row-asof">{resolveText(key('asOf')).replace('{date}', row.observedAt.slice(5))}</span>
    <span className="mi-capital-conditions__lead-row-trend" data-trend-cell={row.id} data-last-date={row.observedAt}
      {...(empty ? { 'data-empty': 'true', 'aria-hidden': 'true' } : {})}>
      <CapitalLeadSparkline points={row.window}
        ariaLabel={resolveText(key('trendAria')).replace('{name}', label)} />
    </span>
  </p>
}

/** 行名键：与读口序列名对齐（TGA 的序列键与行键同名）。 */
function rowKeyOf(id: string): string {
  if (id === 'credit-spread-hy') return 'hy'
  if (id === 'credit-spread-ig') return 'ig'
  if (id === 'reverse-repo') return 'reverseRepo'
  if (id === 'usd-jpy') return 'usdJpy'
  return 'tga'
}

function valueTextOf(row: Extract<LeadValueRow, { state: 'value' }>): string {
  if (row.unit === 'percent') return `${row.value.toFixed(2)}%`
  // 逆回购：库里是十亿美元，屏上用百万美元（用户原型上的写法）。
  if (row.unit === 'billionUsd') return `$${String(Math.round(row.value * 1000))}M`
  // TGA：库里是原始美元（财政部每日报表原样），屏上用十亿美元。
  if (row.unit === 'rawUsd') return `$${billionsTextOf(row.value / 1e9)}B`
  return row.value.toFixed(2)
}

/** 十亿美元文案：$812B、$799.7B（最多一位小数，整数值不带 .0）。 */
function billionsTextOf(billions: number): string {
  const rounded = Math.round(billions * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

function changeWordOf(id: string, change: LeadChange): string {
  if (id === 'credit-spread-hy' || id === 'credit-spread-ig') {
    return change.direction === 'flat' ? 'flat' : change.direction
  }
  if (id === 'usd-jpy') return change.direction === 'flat' ? 'flat' : change.direction === 'up' ? 'rise' : 'fall'
  return change.direction === 'flat' ? 'flat' : change.direction === 'up' ? 'increase' : 'decrease'
}

function changeAmountTextOf(id: string, change: LeadChange): string {
  if (change.unit === 'bp') return `${String(change.magnitude)}bp`
  if (change.unit === 'millionUsd') return `$${String(Math.round(change.magnitude))}M`
  if (change.unit === 'billionUsd') return `$${billionsTextOf(change.magnitude)}B`
  return String(change.magnitude)
}
