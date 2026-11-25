import { shortFlowDate, type FlowChartRow } from './capitalFlowRows'

/**
 * 图与表共用的两行口径说明：**范围句 + 截至句**。
 *
 * 为什么是一个组件而不是两处各写一遍：图上和表里说的是同一件事，各写一遍就会在
 * 「截至哪一天」「哪一组数据」上慢慢分叉（这张卡已经因为两处各写一条样式漂移过一次）。
 * 类名只有 `mi-capital-conditions__flow-note` 一个，样式也只有一处。
 *
 * 为什么由调用方传 `rows` 而不用「今天」：截至句必须报**图上最后一根柱的那一天**，
 * 也就是读者实际看到的那个末点；拿渲染时刻去算会在跨日、缺数时对不上。
 */
export type FlowNoteText = Readonly<{
  /** 范围句：这一系列是什么（例如「全部美元稳定币」）。 */
  flowScope: string
  /** 截至句模板，含 `{date}` 占位。 */
  flowAsOfTemplate: string
}>

export function CapitalFlowProvenance({ text, rows }: Readonly<{
  text: FlowNoteText
  rows: readonly Pick<FlowChartRow, 'tradingDate'>[]
}>): React.ReactElement | null {
  // 一行数据都没有时两行都不画：没有末点，截至句就没有可报的日期。
  const lastDay = rows.at(-1)?.tradingDate
  if (lastDay === undefined) return null
  return <p className="mi-capital-conditions__flow-note">
    <span>{text.flowScope}</span>
    <span>{text.flowAsOfTemplate.replace('{date}', shortFlowDate(lastDay))}</span>
  </p>
}